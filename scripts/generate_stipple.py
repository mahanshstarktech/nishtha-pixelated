#!/usr/bin/env python3
"""
Generate a high-precision blue-noise stippled particle portrait binary (`public/portrait.bin`)
from a source portrait photo, Apple Vision person segmentation mask, and facial landmarks.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, sobel


def polygon_mask(shape: tuple[int, int], pts: list[list[float]], expand_px: float = 0.0) -> np.ndarray:
    """Rasterize a normalized [0,1] polygon onto a float32 mask with optional Gaussian expansion."""
    h, w = shape
    if not pts:
        return np.zeros((h, w), dtype=np.float32)

    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)
    poly_xy = [(p[0] * w, p[1] * h) for p in pts]
    if len(poly_xy) >= 3:
        draw.polygon(poly_xy, fill=255)
    else:
        for x, y in poly_xy:
            r = max(4.0, expand_px * 0.5)
            draw.ellipse((x - r, y - r, x + r, y + r), fill=255)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    if expand_px > 0:
        arr = gaussian_filter(arr, sigma=expand_px)
        mx = float(arr.max())
        if mx > 1e-6:
            arr /= mx
    return arr


def points_halo(shape: tuple[int, int], pts: list[list[float]], sigma: float) -> np.ndarray:
    """Create a smooth Gaussian halo around landmark points."""
    h, w = shape
    acc = np.zeros((h, w), dtype=np.float32)
    if not pts:
        return acc
    for p in pts:
        px = int(np.clip(round(p[0] * w), 0, w - 1))
        py = int(np.clip(round(p[1] * h), 0, h - 1))
        acc[py, px] = 1.0
    acc = gaussian_filter(acc, sigma=sigma)
    mx = float(acc.max())
    if mx > 1e-6:
        acc /= mx
    return acc


class UnifiedBlueNoiseSampler:
    """Shared spatial hash grid so multi-pass importance sampling never overlaps dots."""

    def __init__(self, width: int, height: int, base_cell: float, max_points: int) -> None:
        self.w = width
        self.h = height
        self.cell = base_cell
        self.gw = int(math.ceil(width / base_cell))
        self.gh = int(math.ceil(height / base_cell))
        self.grid = np.full((self.gh, self.gw), -1, dtype=np.int32)
        self.pts_x = np.empty(max_points, dtype=np.float32)
        self.pts_y = np.empty(max_points, dtype=np.float32)
        self.count = 0
        self.max_points = max_points

    def sample_pass(
        self,
        density: np.ndarray,
        min_dist_map: np.ndarray,
        target_add: int,
        rng: np.random.Generator,
        max_attempts: int,
    ) -> tuple[np.ndarray, np.ndarray]:
        flat_density = np.maximum(density.ravel(), 0.0)
        total = float(flat_density.sum())
        if total <= 1e-8 or target_add <= 0:
            return np.empty(0, dtype=np.float32), np.empty(0, dtype=np.float32)

        cdf = np.cumsum(flat_density, dtype=np.float64)
        cdf /= cdf[-1]

        start_idx = self.count
        end_target = min(self.max_points, start_idx + target_add)
        batch_size = min(50000, max_attempts)
        attempts = 0

        w = self.w
        h = self.h
        cell = self.cell
        gw = self.gw
        gh = self.gh
        grid = self.grid
        pts_x = self.pts_x
        pts_y = self.pts_y

        while self.count < end_target and attempts < max_attempts:
            u = rng.random(batch_size)
            indices = np.searchsorted(cdf, u, side="right")
            indices = np.minimum(indices, h * w - 1)
            py_arr = (indices // w).astype(np.float32) + rng.random(batch_size, dtype=np.float32) - 0.5
            px_arr = (indices % w).astype(np.float32) + rng.random(batch_size, dtype=np.float32) - 0.5

            for i in range(batch_size):
                attempts += 1
                px = float(px_arr[i])
                py = float(py_arr[i])
                if px < 0.0 or px >= w or py < 0.0 or py >= h:
                    continue
                ix = int(px)
                iy = int(py)
                d_min = float(min_dist_map[iy, ix])
                d2_min = d_min * d_min

                gx = int(px / cell)
                gy = int(py / cell)
                search_r = int(math.ceil(d_min / cell))

                y0 = max(0, gy - search_r)
                y1 = min(gh - 1, gy + search_r)
                x0 = max(0, gx - search_r)
                x1 = min(gw - 1, gx + search_r)

                collision = False
                for cy in range(y0, y1 + 1):
                    for cx in range(x0, x1 + 1):
                        idx = int(grid[cy, cx])
                        if idx >= 0:
                            dx = px - float(pts_x[idx])
                            dy = py - float(pts_y[idx])
                            if dx * dx + dy * dy < d2_min:
                                collision = True
                                break
                    if collision:
                        break

                if not collision:
                    grid[gy, gx] = self.count
                    pts_x[self.count] = px
                    pts_y[self.count] = py
                    self.count += 1
                    if self.count >= end_target:
                        break

        return (
            pts_x[start_idx : self.count].copy() / float(w),
            pts_y[start_idx : self.count].copy() / float(h),
        )


def build_portrait_atlas(
    image_path: Path,
    mask_path: Path,
    landmarks_path: Path,
    out_bin: Path,
    preview_path: Path | None,
    target_particles: int = 62000,
) -> dict[str, float | int]:
    img_raw = Image.open(image_path).convert("RGB")
    mask_raw = Image.open(mask_path).convert("L")
    landmarks = json.loads(landmarks_path.read_text())

    orig_w, orig_h = img_raw.size

    # Balanced portrait bust framing: centers her eyes/face and cascading curls
    # while leaving out the cropped hand in the bottom-right corner.
    crop_left = 0.03
    crop_top = 0.02
    crop_right = 0.80
    crop_bottom = 0.78

    cx0 = int(round(crop_left * orig_w))
    cy0 = int(round(crop_top * orig_h))
    cx1 = int(round(crop_right * orig_w))
    cy1 = int(round(crop_bottom * orig_h))

    img_crop = img_raw.crop((cx0, cy0, cx1, cy1))
    mask_crop = mask_raw.crop((cx0, cy0, cx1, cy1))

    cw, ch = img_crop.size
    aspect = cw / ch
    proc_h = 1100
    proc_w = int(round(proc_h * aspect))

    img_proc = img_crop.resize((proc_w, proc_h), Image.Resampling.LANCZOS)
    mask_proc = mask_crop.resize((proc_w, proc_h), Image.Resampling.LANCZOS)

    rgb = np.asarray(img_proc, dtype=np.float32) / 255.0
    matte = np.asarray(mask_proc, dtype=np.float32) / 255.0
    matte = gaussian_filter(matte, sigma=1.1)
    matte = np.clip((matte - 0.07) / 0.88, 0.0, 1.0)

    def remap_pts(pts: list[list[float]]) -> list[list[float]]:
        out: list[list[float]] = []
        for x, y in pts:
            nx = (x - crop_left) / (crop_right - crop_left)
            ny = (y - crop_top) / (crop_bottom - crop_top)
            if 0.0 <= nx <= 1.0 and 0.0 <= ny <= 1.0:
                out.append([nx, ny])
        return out

    face = landmarks["faces"][0] if landmarks.get("faces") else {}
    left_eye_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("leftEye", [])), expand_px=4.5)
    right_eye_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("rightEye", [])), expand_px=4.5)
    eyes_m = np.maximum(left_eye_m, right_eye_m)

    pupils_m = np.maximum(
        points_halo((proc_h, proc_w), remap_pts(face.get("leftPupil", [])), sigma=8.0),
        points_halo((proc_h, proc_w), remap_pts(face.get("rightPupil", [])), sigma=8.0),
    )

    brows_m = np.maximum(
        polygon_mask((proc_h, proc_w), remap_pts(face.get("leftEyebrow", [])), expand_px=4.0),
        polygon_mask((proc_h, proc_w), remap_pts(face.get("rightEyebrow", [])), expand_px=4.0),
    )
    lips_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("outerLips", [])), expand_px=5.5)
    nose_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("nose", [])), expand_px=9.0)
    face_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("faceContour", [])), expand_px=20.0)

    feature_m = np.clip(eyes_m * 1.4 + pupils_m * 1.5 + brows_m * 0.9 + lips_m * 1.1 + nose_m * 0.6, 0.0, 1.5)

    yy, xx = np.mgrid[0:proc_h, 0:proc_w].astype(np.float32)
    yn = yy / proc_h
    xn = xx / proc_w

    # Smooth vertical dissolve starting around y=0.60 -> 0 at y=0.97
    v_fade = 1.0 - np.clip((yn - 0.58) / 0.39, 0.0, 1.0)
    v_fade = v_fade * v_fade * (3.0 - 2.0 * v_fade)

    h_fade = np.clip(1.0 - np.maximum(0.0, (np.abs(xn - 0.45) - 0.39) / 0.16), 0.0, 1.0)
    h_fade = h_fade * h_fade * (3.0 - 2.0 * h_fade)

    portrait_alpha = matte * v_fade * h_fade

    # Perceptual luminance + gentle midtone lift + unsharp detail enhancement
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    # Lift midtones slightly so cheek & nose shading reads richly like a studio stipple portrait
    lum_lifted = np.power(np.clip(lum, 0.0, 1.0), 0.86)
    lum_blur = gaussian_filter(lum_lifted, sigma=6.5)
    detail = lum_lifted - lum_blur
    lum_sharp = np.clip(lum_lifted + detail * (0.70 + 1.25 * np.clip(feature_m, 0.0, 1.0)), 0.0, 1.0)

    # Edge magnitude for hair strands, eyelashes, lip crease, and jawline contour
    gx = sobel(lum_sharp, axis=1)
    gy = sobel(lum_sharp, axis=0)
    edge_mag = np.hypot(gx, gy)
    edge_mag = np.clip(edge_mag / (np.percentile(edge_mag, 98.0) + 1e-6), 0.0, 1.0)

    # Hair highlight boost (brighten specular curls slightly outside face)
    hair_region = portrait_alpha * (1.0 - np.clip(face_m, 0.0, 1.0))
    hair_wave_boost = hair_region * (0.20 * edge_mag + 0.12 * np.power(lum_sharp, 0.7))

    density = portrait_alpha * (
        np.power(lum_sharp, 1.04) * (1.0 + 0.85 * face_m)
        + 0.52 * edge_mag * (0.45 + 0.85 * np.clip(feature_m, 0.0, 1.0))
        + 1.85 * eyes_m
        + 2.10 * pupils_m
        + 0.90 * lips_m
        + 0.65 * brows_m
        + hair_wave_boost
        + 0.10 * (0.35 + 0.65 * edge_mag)
    )

    # Minimum spacing in pixels of 1100px canvas (tighter for luminous velvety skin & sharp eyes)
    min_dist = (
        2.35
        - 0.58 * np.clip(face_m, 0.0, 1.0)
        - 0.62 * np.clip(eyes_m + pupils_m + lips_m * 0.65, 0.0, 1.0)
    )
    min_dist = np.clip(min_dist, 1.05, 2.65)

    rng = np.random.default_rng(20261228)
    sampler = UnifiedBlueNoiseSampler(proc_w, proc_h, base_cell=0.58, max_points=target_particles + 9000)

    # Pass 0: ultra-fine micro-dots inside the zoom target eye (iris, pupil, lashes, catchlight)
    # so even at 12x full-screen zoom her eye remains densely stippled and luminous.
    zoom_eye_m = polygon_mask((proc_h, proc_w), remap_pts(face.get("leftEye", [])), expand_px=26.0)
    zoom_pupil_m = points_halo((proc_h, proc_w), remap_pts(face.get("leftPupil", [])), sigma=18.0)
    eye_zoom_density = portrait_alpha * (zoom_eye_m * 2.4 + zoom_pupil_m * 3.2) * (0.22 + 0.78 * lum_sharp + 0.65 * edge_mag)
    eye_zoom_min_dist = np.full((proc_h, proc_w), 0.72, dtype=np.float32)
    ex, ey = sampler.sample_pass(
        eye_zoom_density, eye_zoom_min_dist, 6500, rng, max_attempts=450000
    )

    # Pass 1: crisp high-precision eyes, pupils, lashes, brows, and lips
    feat_density = portrait_alpha * (
        3.0 * eyes_m + 3.4 * pupils_m + 1.35 * lips_m + 1.0 * brows_m + 0.45 * nose_m
    ) * (0.28 + 0.72 * lum_sharp + 0.55 * edge_mag)
    feat_min_dist = np.clip(1.05 + 0.30 * (1.0 - np.clip(eyes_m + pupils_m, 0.0, 1.0)), 1.02, 1.55)
    fx, fy = sampler.sample_pass(
        feat_density, feat_min_dist, int(target_particles * 0.16), rng, max_attempts=700000
    )

    # Pass 2: rich skin, hair curls, and bust stipple body
    bx, by = sampler.sample_pass(
        density, min_dist, int(target_particles * 0.80), rng, max_attempts=3200000
    )

    # Pass 3: subtle drifting ambient stardust halo around the portrait
    halo_ring = gaussian_filter(portrait_alpha, sigma=28.0) - portrait_alpha * 0.78
    halo_density = np.clip(halo_ring, 0.0, 1.0) * 0.65 + 0.015
    halo_min_dist = np.full((proc_h, proc_w), 5.6, dtype=np.float32)
    hx, hy = sampler.sample_pass(
        halo_density, halo_min_dist, int(target_particles * 0.04), rng, max_attempts=240000
    )

    all_x = np.concatenate([ex, fx, bx, hx])
    all_y = np.concatenate([ey, fy, by, hy])
    is_eye_zoom_pass = np.concatenate([
        np.ones(len(ex), dtype=bool),
        np.zeros(len(fx) + len(bx) + len(hx), dtype=bool),
    ])
    is_feat_pass = np.concatenate([
        np.ones(len(ex) + len(fx), dtype=bool),
        np.zeros(len(bx) + len(hx), dtype=bool),
    ])
    is_halo_pass = np.concatenate([
        np.zeros(len(ex) + len(fx) + len(bx), dtype=bool),
        np.ones(len(hx), dtype=bool),
    ])

    n = len(all_x)
    ix = np.clip((all_x * proc_w).astype(np.int32), 0, proc_w - 1)
    iy = np.clip((all_y * proc_h).astype(np.int32), 0, proc_h - 1)

    p_lum = lum_sharp[iy, ix]
    p_alpha = portrait_alpha[iy, ix]
    p_rgb = rgb[iy, ix]
    p_feat = feature_m[iy, ix]
    p_face = face_m[iy, ix]
    p_edge = edge_mag[iy, ix]

    # Calibrate dot brightness for vivid ivory highlights + velvety midtones + delicate hair sheen
    stipple_lum = np.where(
        is_halo_pass,
        rng.uniform(0.10, 0.34, n),
        np.clip(
            (0.20 + 0.80 * np.power(p_lum, 0.82) + 0.16 * p_edge + 0.08 * p_face * p_lum)
            * (0.38 + 0.62 * p_alpha),
            0.06,
            1.0,
        ),
    )

    # Preserve dark pupil center + crisp luminous iris catchlights
    in_pupil = pupils_m[iy, ix] > 0.45
    catchlight = in_pupil & (p_lum > 0.56)
    pupil_dark = in_pupil & (p_lum <= 0.34)
    stipple_lum = np.where(catchlight, np.clip(stipple_lum * 1.32, 0.0, 1.0), stipple_lum)
    stipple_lum = np.where(pupil_dark, stipple_lum * 0.32, stipple_lum)

    base_rad = np.where(
        is_halo_pass,
        rng.uniform(0.42, 0.90, n),
        np.where(
            is_eye_zoom_pass,
            0.38 + 0.44 * np.power(p_lum, 0.72),
            np.where(
                is_feat_pass | (p_feat > 0.45),
                0.48 + 0.64 * np.power(p_lum, 0.72),
                0.54 + 1.08 * np.power(p_lum, 0.80),
            ),
        ),
    )
    base_rad = np.clip(base_rad * (0.74 + 0.26 * p_alpha), 0.38, 2.05)

    zone = np.where(
        is_halo_pass,
        0,
        np.where(p_feat > 0.35, 3, np.where(p_face > 0.35, 2, 1)),
    ).astype(np.uint8)

    # Sweeping arrival delay: locks eyes/right cheek smoothly into trailing curls
    dist_from_face = np.hypot((all_x - 0.54) * aspect, all_y - 0.30)
    sweep_wave = 0.55 * (1.0 - all_x) + 0.35 * dist_from_face + rng.uniform(0.0, 0.20, n)
    sweep_norm = np.clip((sweep_wave - sweep_wave.min()) / (sweep_wave.max() - sweep_wave.min() + 1e-6), 0.0, 1.0)

    # Center portrait cleanly in aspect-normalized space (y-up for WebGL)
    norm_x = (all_x - 0.48) * aspect
    norm_y = 0.47 - all_y

    out_bin.parent.mkdir(parents=True, exist_ok=True)
    with out_bin.open("wb") as f:
        f.write(struct.pack("<4sIfI", b"NSP1", n, float(aspect), 0))
        rad_u8 = np.clip(np.round((base_rad - 0.35) / (2.20 - 0.35) * 255.0), 0, 255).astype(np.uint8)
        lum_u8 = np.clip(np.round(stipple_lum * 255.0), 0, 255).astype(np.uint8)
        r_u8 = np.clip(np.round(p_rgb[:, 0] * 255.0), 0, 255).astype(np.uint8)
        g_u8 = np.clip(np.round(p_rgb[:, 1] * 255.0), 0, 255).astype(np.uint8)
        b_u8 = np.clip(np.round(p_rgb[:, 2] * 255.0), 0, 255).astype(np.uint8)
        phase_u8 = rng.integers(0, 256, size=n, dtype=np.uint8)
        delay_u8 = np.clip(np.round(sweep_norm * 255.0), 0, 255).astype(np.uint8)

        rec_dtype = np.dtype([
            ("x", "<f4"),
            ("y", "<f4"),
            ("rad", "u1"),
            ("lum", "u1"),
            ("r", "u1"),
            ("g", "u1"),
            ("b", "u1"),
            ("zone", "u1"),
            ("phase", "u1"),
            ("delay", "u1"),
        ])
        records = np.empty(n, dtype=rec_dtype)
        records["x"] = norm_x.astype(np.float32)
        records["y"] = norm_y.astype(np.float32)
        records["rad"] = rad_u8
        records["lum"] = lum_u8
        records["r"] = r_u8
        records["g"] = g_u8
        records["b"] = b_u8
        records["zone"] = zone
        records["phase"] = phase_u8
        records["delay"] = delay_u8
        f.write(records.tobytes())

    if preview_path is not None:
        pw, ph = int(round(1400 * aspect)), 1400
        canvas = np.zeros((ph, pw, 3), dtype=np.float32)
        px_c = ((norm_x / aspect + 0.48) * pw).astype(np.float32)
        py_c = ((0.47 - norm_y) * ph).astype(np.float32)

        c_r = 0.99 * stipple_lum
        c_g = 0.89 * np.power(stipple_lum, 1.05)
        c_b = 0.78 * np.power(stipple_lum, 1.16)

        for idx in range(n):
            cx = px_c[idx]
            cy = py_c[idx]
            r_px = float(base_rad[idx]) * 0.92
            ix0 = max(0, int(math.floor(cx - r_px - 1)))
            ix1 = min(pw - 1, int(math.ceil(cx + r_px + 1)))
            iy0 = max(0, int(math.floor(cy - r_px - 1)))
            iy1 = min(ph - 1, int(math.ceil(cy + r_px + 1)))
            for yy_i in range(iy0, iy1 + 1):
                dy = yy_i - cy
                for xx_i in range(ix0, ix1 + 1):
                    dx = xx_i - cx
                    dist = math.sqrt(dx * dx + dy * dy)
                    cov = max(0.0, min(1.0, r_px + 0.45 - dist))
                    if cov > 0.0:
                        canvas[yy_i, xx_i, 0] = max(canvas[yy_i, xx_i, 0], c_r[idx] * cov)
                        canvas[yy_i, xx_i, 1] = max(canvas[yy_i, xx_i, 1], c_g[idx] * cov)
                        canvas[yy_i, xx_i, 2] = max(canvas[yy_i, xx_i, 2], c_b[idx] * cov)

        preview_img = Image.fromarray(np.clip(canvas * 255.0, 0, 255).astype(np.uint8), mode="RGB")
        preview_path.parent.mkdir(parents=True, exist_ok=True)
        preview_img.save(preview_path)

    return {
        "particles": int(n),
        "feature_pass": int(len(fx)),
        "body_pass": int(len(bx)),
        "halo_pass": int(len(hx)),
        "aspect": round(aspect, 5),
        "bytes": out_bin.stat().st_size,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--mask", type=Path, required=True)
    parser.add_argument("--landmarks", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--preview", type=Path, default=None)
    parser.add_argument("--count", type=int, default=62000)
    args = parser.parse_args()

    stats = build_portrait_atlas(
        image_path=args.image,
        mask_path=args.mask,
        landmarks_path=args.landmarks,
        out_bin=args.out,
        preview_path=args.preview,
        target_particles=args.count,
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
