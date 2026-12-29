import './style.css';
import { parsePortraitAtlas } from './atlas.ts';
import { collectDeviceSnapshot } from './deviceTelemetry.ts';
import { computeViewportLayout } from './layout.ts';
import { createPortraitRenderer, type PortraitRenderer } from './renderer.ts';
import { ParticleSimulation, QUESTION_START_SEC } from './simulation.ts';
import { isValidPhoneNumber, notifyTelegramEvent, sendPhoneToTelegram } from './telegram.ts';
import {
  buildTextMorphTargets,
  buildTextboxMorphTargets,
  computeTextBoxGeometry,
  questionLinesForLayout,
} from './textTargets.ts';
import type { PaletteMode, PointerState, SafeInsets, ViewportLayout } from './types.ts';

function getElement<T extends Element>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Expected #${id} to be an instance of ${ctor.name}`);
  }
  return el;
}

function readSafeInsets(): SafeInsets {
  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.inset = '0';
  probe.style.paddingTop = 'env(safe-area-inset-top, 0px)';
  probe.style.paddingRight = 'env(safe-area-inset-right, 0px)';
  probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)';
  probe.style.paddingLeft = 'env(safe-area-inset-left, 0px)';
  probe.style.pointerEvents = 'none';
  probe.style.visibility = 'hidden';
  document.body.appendChild(probe);

  const cs = getComputedStyle(probe);
  const insets: SafeInsets = {
    top: Number.parseFloat(cs.paddingTop) || 0,
    right: Number.parseFloat(cs.paddingRight) || 0,
    bottom: Number.parseFloat(cs.paddingBottom) || 0,
    left: Number.parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return insets;
}

async function bootstrap(): Promise<void> {
  const stage = getElement('stage', HTMLElement);
  const canvas = getElement('portrait-canvas', HTMLCanvasElement);
  const loader = getElement('loader', HTMLElement);
  const controls = getElement('controls', HTMLElement);
  const btnReplay = getElement('btn-replay', HTMLButtonElement);
  const btnPause = getElement('btn-pause', HTMLButtonElement);
  const iconPause = getElement('icon-pause', SVGElement);
  const iconPlay = getElement('icon-play', SVGElement);
  const labelPause = getElement('label-pause', HTMLElement);
  const liveStatus = getElement('live-status', HTMLElement);

  const questionOverlay = getElement('question-overlay', HTMLElement);
  const btnYes = getElement('btn-yes', HTMLButtonElement);
  const btnNo = getElement('btn-no', HTMLButtonElement);

  const declinedOverlay = getElement('declined-overlay', HTMLElement);
  const btnReconsider = getElement('btn-reconsider', HTMLButtonElement);
  const btnReplayDeclined = getElement('btn-replay-declined', HTMLButtonElement);

  const textboxOverlay = getElement('textbox-overlay', HTMLElement);
  const phoneForm = getElement('phone-form', HTMLFormElement);
  const phoneInput = getElement('phone-input', HTMLInputElement);
  const btnOkay = getElement('btn-okay', HTMLButtonElement);
  const phoneFeedback = getElement('phone-feedback', HTMLElement);

  const confirmedOverlay = getElement('confirmed-overlay', HTMLElement);
  const btnReplayDone = getElement('btn-replay-done', HTMLButtonElement);

  const paletteButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-palette]'));

  const response = await fetch('./portrait.bin');
  if (!response.ok) {
    throw new Error(`Failed to fetch portrait atlas (${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  const atlas = parsePortraitAtlas(buffer);

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointerQuery = window.matchMedia('(pointer: fine)');

  let reducedMotion = motionQuery.matches;
  let paused = false;
  let activePalette: PaletteMode = 'champagne';

  let layout: ViewportLayout = computeViewportLayout(
    stage.clientWidth || window.innerWidth,
    stage.clientHeight || window.innerHeight,
    window.devicePixelRatio || 1,
    atlas.aspect,
    readSafeInsets(),
  );

  const sim = new ParticleSimulation(atlas, reducedMotion, layout.maxEyeZoom);
  const renderer: PortraitRenderer = createPortraitRenderer(canvas, atlas);

  const getVisualViewport = () => {
    const vv = window.visualViewport;
    return vv
      ? { height: vv.height, offsetTop: vv.offsetTop }
      : { height: window.innerHeight, offsetTop: 0 };
  };

  const syncDotBoxCss = (): void => {
    const geom = computeTextBoxGeometry(layout, getVisualViewport());
    phoneForm.style.setProperty('--box-w', `${geom.cssWidthPx}px`);
    phoneForm.style.setProperty('--box-h', `${geom.cssHeightPx}px`);
    phoneForm.style.setProperty('--box-center-y', `${geom.cssCenterYFromTopPx}px`);
  };

  const applyLayout = (): void => {
    const cssW = stage.clientWidth || window.innerWidth;
    const cssH = stage.clientHeight || window.innerHeight;
    layout = computeViewportLayout(
      cssW,
      cssH,
      window.devicePixelRatio || 1,
      atlas.aspect,
      readSafeInsets(),
    );
    sim.setMaxEyeZoom(layout.maxEyeZoom);
    if (canvas.width !== layout.bufferWidth || canvas.height !== layout.bufferHeight) {
      canvas.width = layout.bufferWidth;
      canvas.height = layout.bufferHeight;
    }
    syncDotBoxCss();
    renderer.resize(layout);
  };

  applyLayout();

  let rafId = 0;
  let lastFrameMs = performance.now();
  let pageHidden = document.hidden;
  let contentSkipped = false;
  let idleTimer = 0;
  let questionShown = false;

  const pointer = {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  };

  const hideAllOverlays = (): void => {
    for (const el of [questionOverlay, declinedOverlay, textboxOverlay, confirmedOverlay]) {
      el.classList.remove('is-visible');
      el.classList.add('is-hidden');
    }
    controls.classList.remove('is-hidden');
  };

  const showOverlay = (el: HTMLElement): void => {
    for (const other of [questionOverlay, declinedOverlay, textboxOverlay, confirmedOverlay]) {
      if (other !== el) {
        other.classList.remove('is-visible');
        other.classList.add('is-hidden');
      }
    }
    controls.classList.add('is-hidden');
    el.classList.remove('is-hidden');
    window.requestAnimationFrame(() => {
      el.classList.add('is-visible');
    });
  };

  const resetIdleTimer = (): void => {
    controls.classList.remove('is-idle');
    window.clearTimeout(idleTimer);
    if (finePointerQuery.matches) {
      idleTimer = window.setTimeout(() => {
        controls.classList.add('is-idle');
      }, 4800);
    }
  };

  const updatePointerCoords = (clientX: number, clientY: number, dtSec: number): void => {
    const rect = canvas.getBoundingClientRect();
    const bufX = (clientX - rect.left) * layout.dpr;
    const bufY = (clientY - rect.top) * layout.dpr;
    const cam = sim.getCamera();
    const nx = (bufX - layout.centerX) / (layout.portraitScalePx * cam.zoom) + cam.x;
    const ny = (layout.centerY - bufY) / (layout.portraitScalePx * cam.zoom) + cam.y;

    if (pointer.active && dtSec > 0.001) {
      const rawVx = (nx - pointer.x) / dtSec;
      const rawVy = (ny - pointer.y) / dtSec;
      pointer.vx = pointer.vx * 0.55 + Math.max(-2.5, Math.min(2.5, rawVx)) * 0.45;
      pointer.vy = pointer.vy * 0.55 + Math.max(-2.5, Math.min(2.5, rawVy)) * 0.45;
    } else {
      pointer.vx = 0;
      pointer.vy = 0;
    }
    pointer.x = nx;
    pointer.y = ny;
    pointer.active = true;
  };

  let lastPointerMoveMs = performance.now();

  canvas.addEventListener('pointerdown', (ev: PointerEvent) => {
    lastPointerMoveMs = performance.now();
    updatePointerCoords(ev.clientX, ev.clientY, 0.016);
    resetIdleTimer();
  });

  canvas.addEventListener('pointermove', (ev: PointerEvent) => {
    const now = performance.now();
    const dtSec = (now - lastPointerMoveMs) / 1000;
    lastPointerMoveMs = now;
    updatePointerCoords(ev.clientX, ev.clientY, dtSec);
    resetIdleTimer();
  });

  const clearPointer = (): void => {
    pointer.active = false;
    pointer.vx = 0;
    pointer.vy = 0;
  };

  canvas.addEventListener('pointerup', clearPointer);
  canvas.addEventListener('pointercancel', clearPointer);
  canvas.addEventListener('pointerleave', clearPointer);

  const transitionToQuestion = (): void => {
    if (questionShown) return;
    questionShown = true;
    notifyTelegramEvent('animation-completed', {
      viewport: `${layout.cssWidth}x${layout.cssHeight}`,
    });
    const targets = buildTextMorphTargets(questionLinesForLayout(layout), layout, atlas.count, 0.08);
    sim.morphTo(targets, 'question', layout.halfViewW, layout.halfViewH);
    liveStatus.textContent = 'Can I have your phone number?';
    window.setTimeout(() => {
      if (sim.getPhase() === 'question') {
        showOverlay(questionOverlay);
      }
    }, reducedMotion ? 100 : 1200);
  };

  const transitionToTextbox = (): void => {
    syncDotBoxCss();
    const targets = buildTextboxMorphTargets(
      ['Your phone number'],
      layout,
      atlas.count,
      getVisualViewport(),
    );
    sim.morphTo(targets, 'textbox', layout.halfViewW, layout.halfViewH);
    phoneFeedback.textContent = '';
    liveStatus.textContent = 'Enter your phone number';
    showOverlay(textboxOverlay);
    window.setTimeout(() => {
      phoneInput.focus();
    }, 350);
  };

  const transitionToDeclined = (): void => {
    const targets = buildTextMorphTargets(['Maybe another time ✨'], layout, atlas.count, 0.06);
    sim.morphTo(targets, 'declined', layout.halfViewW, layout.halfViewH);
    liveStatus.textContent = 'Maybe another time';
    showOverlay(declinedOverlay);
  };

  const transitionToConfirmed = (): void => {
    const targets = buildTextMorphTargets(['Thank you ✨'], layout, atlas.count, 0.06);
    sim.morphTo(targets, 'confirmed', layout.halfViewW, layout.halfViewH);
    liveStatus.textContent = 'Phone number sent';
    showOverlay(confirmedOverlay);
  };

  const syncPauseUI = (): void => {
    labelPause.textContent = paused ? 'Play' : 'Pause';
    iconPause.classList.toggle('is-hidden', paused);
    iconPlay.classList.toggle('is-hidden', !paused);
    liveStatus.textContent = paused ? 'Animation paused' : 'Animation playing';
  };

  const setPalette = (mode: PaletteMode): void => {
    activePalette = mode;
    for (const btn of paletteButtons) {
      const isTarget = btn.dataset.palette === mode;
      btn.classList.toggle('is-active', isTarget);
      btn.setAttribute('aria-pressed', isTarget ? 'true' : 'false');
    }
    liveStatus.textContent = `Palette changed to ${mode}`;
    renderFrame(0);
  };

  const triggerReplay = (notify = true): void => {
    if (notify) {
      notifyTelegramEvent('replayed', { fromPhase: sim.getPhase() });
    }
    paused = false;
    questionShown = false;
    phoneInput.value = '';
    phoneFeedback.textContent = '';
    hideAllOverlays();
    syncPauseUI();
    sim.reset(reducedMotion);
    liveStatus.textContent = 'Replaying portrait formation';
    resetIdleTimer();
    scheduleLoop();

    if (reducedMotion) {
      window.setTimeout(transitionToQuestion, 2400);
    }
  };

  const togglePause = (): void => {
    paused = !paused;
    syncPauseUI();
    resetIdleTimer();
    if (!paused) {
      lastFrameMs = performance.now();
      scheduleLoop();
    }
  };

  btnReplay.addEventListener('click', () => triggerReplay(true));
  btnReplayDeclined.addEventListener('click', () => triggerReplay(true));
  btnReplayDone.addEventListener('click', () => triggerReplay(true));
  btnPause.addEventListener('click', togglePause);

  btnYes.addEventListener('click', () => {
    notifyTelegramEvent('answer-yes');
    transitionToTextbox();
  });
  btnReconsider.addEventListener('click', () => {
    notifyTelegramEvent('answer-reconsider-yes');
    transitionToTextbox();
  });
  btnNo.addEventListener('click', () => {
    notifyTelegramEvent('answer-no');
    transitionToDeclined();
  });

  phoneForm.addEventListener('submit', async (ev: SubmitEvent) => {
    ev.preventDefault();
    const raw = phoneInput.value;
    if (!isValidPhoneNumber(raw)) {
      phoneFeedback.textContent = 'Please enter a valid phone number.';
      phoneInput.focus();
      return;
    }

    btnOkay.disabled = true;
    btnOkay.textContent = 'Sending…';
    phoneFeedback.textContent = '';

    const result = await sendPhoneToTelegram(raw);
    btnOkay.disabled = false;
    btnOkay.textContent = 'Okay';

    if (result.ok) {
      transitionToConfirmed();
    } else {
      phoneFeedback.textContent = result.error ?? 'Could not send right now. Please try again.';
    }
  });

  for (const btn of paletteButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.palette;
      if (mode === 'champagne' || mode === 'rose' || mode === 'natural') {
        setPalette(mode);
        resetIdleTimer();
      }
    });
  }

  window.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) {
      return;
    }
    if (ev.target instanceof HTMLButtonElement) {
      if (ev.key === ' ' || ev.key === 'Enter') return;
    }
    if (ev.key === ' ' || ev.key.toLowerCase() === 'p') {
      if (sim.isPortraitPhase()) {
        ev.preventDefault();
        togglePause();
      }
    } else if (ev.key.toLowerCase() === 'r') {
      ev.preventDefault();
      triggerReplay(true);
    } else if (ev.key.toLowerCase() === 'm') {
      ev.preventDefault();
      const order: readonly PaletteMode[] = ['champagne', 'rose', 'natural'];
      const next = order[(order.indexOf(activePalette) + 1) % order.length] ?? 'champagne';
      setPalette(next);
    } else if (ev.key === '1') {
      setPalette('champagne');
    } else if (ev.key === '2') {
      setPalette('rose');
    } else if (ev.key === '3') {
      setPalette('natural');
    }
  });

  const refreshMorphTargetsOnResize = (): void => {
    const phase = sim.getPhase();
    if (phase === 'question') {
      const t = buildTextMorphTargets(questionLinesForLayout(layout), layout, atlas.count, 0.08);
      sim.morphTo(t, 'question', layout.halfViewW, layout.halfViewH);
    } else if (phase === 'textbox') {
      syncDotBoxCss();
      const t = buildTextboxMorphTargets(
        ['Your phone number'],
        layout,
        atlas.count,
        getVisualViewport(),
      );
      sim.morphTo(t, 'textbox', layout.halfViewW, layout.halfViewH);
    } else if (phase === 'declined') {
      const t = buildTextMorphTargets(['Maybe another time ✨'], layout, atlas.count, 0.06);
      sim.morphTo(t, 'declined', layout.halfViewW, layout.halfViewH);
    } else if (phase === 'confirmed') {
      const t = buildTextMorphTargets(['Thank you ✨'], layout, atlas.count, 0.06);
      sim.morphTo(t, 'confirmed', layout.halfViewW, layout.halfViewH);
    }
  };

  const resizeObserver = new ResizeObserver(() => {
    applyLayout();
    refreshMorphTargetsOnResize();
    renderFrame(0);
  });
  resizeObserver.observe(stage);

  window.addEventListener('resize', () => {
    applyLayout();
    refreshMorphTargetsOnResize();
    renderFrame(0);
  });

  window.visualViewport?.addEventListener('resize', () => {
    if (sim.getPhase() === 'textbox') {
      syncDotBoxCss();
      const t = buildTextboxMorphTargets(
        ['Your phone number'],
        layout,
        atlas.count,
        getVisualViewport(),
      );
      sim.morphTo(t, 'textbox', layout.halfViewW, layout.halfViewH);
      renderFrame(0);
    }
  });

  window.visualViewport?.addEventListener('scroll', () => {
    if (sim.getPhase() === 'textbox') {
      syncDotBoxCss();
    }
  });

  motionQuery.addEventListener('change', (ev: MediaQueryListEvent) => {
    reducedMotion = ev.matches;
    triggerReplay(false);
  });

  document.addEventListener('visibilitychange', () => {
    pageHidden = document.hidden;
    if (!pageHidden && !paused) {
      lastFrameMs = performance.now();
      scheduleLoop();
    }
  });

  stage.addEventListener('contentvisibilityautostatechange', (ev: Event) => {
    if ('skipped' in ev && typeof ev.skipped === 'boolean') {
      contentSkipped = ev.skipped;
      if (!contentSkipped && !paused) {
        lastFrameMs = performance.now();
        scheduleLoop();
      }
    }
  });

  const renderFrame = (dtSec: number): void => {
    const ptrState: PointerState = pointer;
    if (dtSec > 0) {
      sim.step(dtSec, ptrState);
      pointer.vx *= 0.85;
      pointer.vy *= 0.85;
    }

    if (!questionShown && sim.isPortraitPhase() && sim.getElapsed() >= QUESTION_START_SEC) {
      transitionToQuestion();
    }

    renderer.render(sim, layout, sim.getCamera(), sim.getElapsed(), activePalette, reducedMotion);
  };

  const tick = (nowMs: number): void => {
    rafId = 0;
    if (paused || pageHidden || contentSkipped) {
      return;
    }
    const dtSec = Math.max(0.001, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;
    renderFrame(dtSec);
    scheduleLoop();
  };

  const scheduleLoop = (): void => {
    if (rafId === 0 && !paused && !pageHidden && !contentSkipped) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  renderFrame(0.016);
  loader.classList.add('is-done');
  syncPauseUI();
  resetIdleTimer();

  let openedSent = false;
  const sendOpenedReport = (device?: Awaited<ReturnType<typeof collectDeviceSnapshot>>): void => {
    if (openedSent) return;
    openedSent = true;
    notifyTelegramEvent('opened', {
      viewport: `${layout.cssWidth}x${layout.cssHeight}`,
      ...(device ? { device } : {}),
    });
  };

  window.addEventListener(
    'pagehide',
    () => {
      sendOpenedReport();
    },
    { once: true },
  );

  void collectDeviceSnapshot(canvas).then((device) => {
    sendOpenedReport(device);
  });

  if (reducedMotion) {
    window.setTimeout(transitionToQuestion, 2400);
  }

  scheduleLoop();
}

bootstrap().catch((err: unknown) => {
  const loaderText = document.querySelector('.loader-text');
  if (loaderText) {
    loaderText.textContent =
      err instanceof Error ? `Unable to load portrait: ${err.message}` : 'Unable to load portrait';
  }
});
