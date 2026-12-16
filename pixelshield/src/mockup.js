/**
 * PixelShield Studio — mockup composer
 * ---------------------------------------------------------------------------
 * Draws a screenshot or photo into a window frame on a gradient, with a real
 * shadow and an optional watermark. Everything is geometry + canvas calls, so
 * `layout()` can be asserted on its own and the rendered pixels come from the
 * same numbers the preview shows.
 *
 * Sizes are expressed relative to the image width, so a 1440 px screenshot and
 * a 720 px thumbnail look like the same picture at different sizes.
 *
 * @module src/mockup
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});
  const Image = () => PPS.Image;

  const BACKGROUNDS = Object.freeze({
    aurora: { light: false, stops: [[0, '#121a33'], [0.55, '#1d1a45'], [1, '#0b1020']], glows: ['rgba(107,123,255,0.45)', 'rgba(52,211,153,0.28)'] },
    sunset: { light: false, stops: [[0, '#2b0f2e'], [0.55, '#6b1f3a'], [1, '#e08a4e']], glows: ['rgba(251,191,36,0.35)', 'rgba(244,114,182,0.3)'] },
    mint: { light: true, stops: [[0, '#eefaf3'], [0.6, '#d8f0e4'], [1, '#c7e6d8']], glows: ['rgba(255,255,255,0.7)', 'rgba(16,185,129,0.16)'] },
    graphite: { light: false, stops: [[0, '#23272d'], [0.6, '#31363d'], [1, '#16191d']], glows: ['rgba(255,255,255,0.10)', 'rgba(0,0,0,0.25)'] },
    paper: { light: true, stops: [[0, '#fbf8f1'], [0.6, '#f1eadd'], [1, '#e3d9c8']], glows: ['rgba(255,255,255,0.8)', 'rgba(180,155,110,0.12)'] },
    cobalt: { light: false, stops: [[0, '#0a1f45'], [0.55, '#123a72'], [1, '#08203f']], glows: ['rgba(96,165,250,0.4)', 'rgba(167,139,250,0.25)'] },
  });

  const BACKGROUND_IDS = Object.freeze(Object.keys(BACKGROUNDS));

  const FRAMES = Object.freeze(['none', 'macos', 'browser', 'card']);

  const CHROME_RATIO = Object.freeze({
    none: 0,
    card: 0,
    macos: 0.036,
    browser: 0.076,
  });

  const MIN_CHROME = 12;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Pure geometry for one mockup. No canvas involved, so this is directly
   * testable and the renderer cannot drift from the preview layout.
   *
   * @param {Object} opts
   * @param {number} opts.imageW
   * @param {number} opts.imageH
   * @param {'none'|'macos'|'browser'|'card'} [opts.frame]
   * @param {number} [opts.padding] percent of the shorter image side
   * @param {number} [opts.radius] radius units — pixels at 1000 px image width
   */
  function layout(opts) {
    const imageW = Math.max(1, Math.round(opts.imageW));
    const imageH = Math.max(1, Math.round(opts.imageH));
    const frame = FRAMES.includes(opts.frame) ? opts.frame : 'macos';
    const paddingPct = clamp(Number(opts.padding ?? 9), 0, 22);
    const padding = Math.round((Math.min(imageW, imageH) * paddingPct) / 100);

    const rawChrome = Math.round(imageW * CHROME_RATIO[frame]);
    const chrome = frame === 'none' || frame === 'card' ? 0 : Math.max(MIN_CHROME, Math.round(rawChrome / 2) * 2);

    const radius = Math.round(clamp(Number(opts.radius ?? 14), 0, 40) * (imageW / 1000));

    return {
      frame,
      padding,
      chrome,
      radius,
      width: imageW + padding * 2,
      height: imageH + chrome + padding * 2,
      image: { x: padding, y: padding + chrome, w: imageW, h: imageH },
      window: { x: padding, y: padding, w: imageW, h: imageH + chrome },
      paddingPct,
    };
  }

  function drawBackground(ctx, width, height, id) {
    const preset = BACKGROUNDS[id] || BACKGROUNDS.aurora;
    const gradient = ctx.createLinearGradient(0, 0, width * 0.8, height);
    preset.stops.forEach(([stop, color]) => gradient.addColorStop(stop, color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const glowA = ctx.createRadialGradient(width * 0.18, height * 0.1, 0, width * 0.18, height * 0.1, width * 0.8);
    glowA.addColorStop(0, preset.glows[0]);
    glowA.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, width, height);

    const glowB = ctx.createRadialGradient(width * 0.88, height * 0.92, 0, width * 0.88, height * 0.92, width * 0.7);
    glowB.addColorStop(0, preset.glows[1]);
    glowB.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, width, height);
  }

  function isLightBackground(id) {
    return Boolean((BACKGROUNDS[id] || BACKGROUNDS.aurora).light);
  }

  function drawShadow(ctx, box, radius, strength) {
    const amount = clamp(strength, 0, 100) / 100;
    if (amount <= 0) return;
    const blur = Math.max(4, box.w * 0.03) * (0.6 + amount);
    ctx.save();
    ctx.shadowColor = `rgba(6, 8, 14, ${(0.42 * amount).toFixed(3)})`;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = blur * 0.28;
    ctx.fillStyle = 'rgba(0,0,0,1)';
    Image().roundRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.fill();
    ctx.restore();
  }

  function drawMacosChrome(ctx, win, title) {
    const barH = win.chrome;
    const accent = ['#ff5f57', '#febc2e', '#28c840'];
    const dot = Math.max(3, Math.round(win.w * 0.0042));
    const gap = dot * 2.4;
    const cx = win.x + dot * 2.6;
    const cy = win.y + barH / 2;
    accent.forEach((color, index) => {
      ctx.beginPath();
      ctx.arc(cx + index * gap, cy, dot, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });
    if (title) {
      const size = Math.max(9, Math.round(win.w * 0.0105));
      ctx.font = `600 ${size}px ${Image().FONT}`;
      ctx.fillStyle = 'rgba(60,66,76,0.72)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, win.x + win.w / 2, cy, win.w * 0.5);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
  }

  function drawBrowserChrome(ctx, win, radius, domain) {
    const barH = win.chrome;
    const tabsH = Math.round(barH * 0.46);
    const pad = Math.max(4, Math.round(win.w * 0.008));

    // tab strip
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(win.x, win.y, win.w, tabsH);
    const tabW = Math.min(win.w * 0.3, Math.max(80, win.w * 0.22));
    ctx.fillStyle = '#f7f8fa';
    Image().roundRect(ctx, win.x + pad, win.y + tabsH * 0.2, tabW, tabsH * 0.9, Math.max(3, radius * 0.3));
    ctx.fill();
    const dot = Math.max(2, Math.round(win.w * 0.0032));
    ctx.beginPath();
    ctx.arc(win.x + pad + tabW * 0.16, win.y + tabsH * 0.62, dot, 0, Math.PI * 2);
    ctx.fillStyle = '#6b7bff';
    ctx.fill();
    const titleSize = Math.max(8, Math.round(win.w * 0.0078));
    ctx.font = `500 ${titleSize}px ${Image().FONT}`;
    ctx.fillStyle = 'rgba(60,66,76,0.8)';
    ctx.textBaseline = 'middle';
    ctx.fillText(domain || 'example.com', win.x + pad + tabW * 0.3, win.y + tabsH * 0.62, tabW * 0.6);

    // toolbar / address pill
    const pillH = Math.max(8, Math.round(barH * 0.34));
    const pillY = win.y + tabsH + (barH - tabsH - pillH) / 2;
    const pillX = win.x + pad * 2;
    const pillW = Math.min(win.w * 0.6, win.w - pad * 4);
    ctx.fillStyle = '#ffffff';
    Image().roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16,19,26,0.08)';
    ctx.lineWidth = Math.max(0.6, win.w * 0.0006);
    ctx.stroke();

    const lockSize = pillH * 0.42;
    ctx.fillStyle = 'rgba(70,78,90,0.7)';
    ctx.fillRect(pillX + pillH * 0.5, pillY + pillH * 0.42, lockSize * 0.8, lockSize * 0.55);
    ctx.strokeStyle = 'rgba(70,78,90,0.7)';
    ctx.lineWidth = Math.max(0.7, pillH * 0.07);
    ctx.beginPath();
    ctx.arc(pillX + pillH * 0.5 + lockSize * 0.4, pillY + pillH * 0.42, lockSize * 0.32, Math.PI, Math.PI * 2);
    ctx.stroke();

    ctx.font = `400 ${Math.max(8, Math.round(pillH * 0.46))}px ${Image().FONT}`;
    ctx.fillStyle = '#2b3038';
    ctx.textBaseline = 'middle';
    ctx.fillText(domain || 'example.com', pillX + pillH * 1.05, pillY + pillH * 0.54, pillW - pillH * 1.4);
    ctx.textBaseline = 'alphabetic';
  }

  function drawWatermark(ctx, width, height, watermark, light) {
    if (!watermark || watermark.style === 'none' || !watermark.text) return;
    const text = String(watermark.text);
    const alpha = clamp(Number(watermark.opacity ?? 55), 0, 100) / 100;
    const size = Math.max(8, Math.round((width * clamp(Number(watermark.size ?? 3), 1, 9)) / 100));
    const color = light ? `rgba(24,28,36,${alpha})` : `rgba(255,255,255,${alpha})`;

    ctx.save();
    ctx.font = `600 ${size}px ${Image().FONT}`;
    ctx.fillStyle = color;

    if (watermark.style === 'tile') {
      const stepX = Math.max(size * 4, ctx.measureText(text).width + size * 6);
      const stepY = Math.max(size * 5, size * 4);
      ctx.translate(width / 2, height / 2);
      ctx.rotate((-28 * Math.PI) / 180);
      const reach = Math.hypot(width, height) / 2 + stepX;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let y = -reach; y <= reach; y += stepY) {
        for (let x = -reach; x <= reach; x += stepX) {
          ctx.fillText(text, x, y);
        }
      }
    } else {
      const pad = Math.round(width * 0.034);
      const position = watermark.position || 'br';
      const left = position === 'bl' || position === 'tl';
      const top = position === 'tl' || position === 'tr';
      ctx.textAlign = left ? 'left' : 'right';
      ctx.textBaseline = top ? 'top' : 'bottom';
      const x = left ? pad : width - pad;
      const y = top ? pad : height - pad;
      ctx.shadowColor = light ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = size * 0.5;
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  }

  function drawCredit(ctx, width, height, text) {
    if (!text) return;
    const size = Math.max(8, Math.round(width * 0.0115));
    ctx.save();
    ctx.font = `600 ${size}px ${Image().FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = size * 0.6;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(text, width - size, height - size * 0.85);
    ctx.restore();
  }

  /**
   * Render a mockup onto `canvas`.
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLCanvasElement} source
   * @param {Object} opts
   */
  function render(canvas, source, opts) {
    const geo = layout({
      imageW: source.width,
      imageH: source.height,
      frame: opts.frame,
      padding: opts.padding,
      radius: opts.radius,
    });
    canvas.width = geo.width;
    canvas.height = geo.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const transparent = opts.background === 'transparent';
    if (!transparent) drawBackground(ctx, canvas.width, canvas.height, opts.background);
    const light = !transparent && isLightBackground(opts.background);

    const windowBox = { x: geo.window.x, y: geo.window.y, w: geo.window.w, h: geo.window.h };
    if (geo.frame !== 'none') drawShadow(ctx, windowBox, geo.radius, opts.shadow ?? 55);

    ctx.save();
    Image().roundRect(ctx, windowBox.x, windowBox.y, windowBox.w, windowBox.h, geo.radius);
    ctx.clip();

    if (geo.frame === 'macos') {
      ctx.fillStyle = '#f4f5f7';
      ctx.fillRect(windowBox.x, windowBox.y, windowBox.w, geo.chrome);
      drawMacosChrome(ctx, { x: windowBox.x, y: windowBox.y, w: windowBox.w, chrome: geo.chrome }, opts.windowTitle);
    } else if (geo.frame === 'browser') {
      ctx.fillStyle = '#e8eaee';
      ctx.fillRect(windowBox.x, windowBox.y, windowBox.w, geo.chrome);
      drawBrowserChrome(ctx, { x: windowBox.x, y: windowBox.y, w: windowBox.w, chrome: geo.chrome }, geo.radius, opts.domain);
    } else if (geo.frame === 'card') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(windowBox.x, windowBox.y, windowBox.w, windowBox.h);
    }

    // The screenshot itself.
    const img = geo.image;
    if (geo.frame === 'card') {
      ctx.save();
      Image().roundRect(ctx, img.x, img.y, img.w, img.h, Math.max(0, geo.radius * 0.5));
      ctx.clip();
      ctx.drawImage(source, img.x, img.y, img.w, img.h);
      ctx.restore();
    } else {
      ctx.drawImage(source, img.x, img.y, img.w, img.h);
    }
    ctx.restore();

    // Window edge: a hairline plus an inner highlight reads as glass.
    if (geo.frame !== 'none') {
      ctx.save();
      Image().roundRect(ctx, windowBox.x + 0.5, windowBox.y + 0.5, windowBox.w - 1, windowBox.h - 1, geo.radius);
      ctx.strokeStyle = light ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    drawWatermark(ctx, canvas.width, canvas.height, opts.watermark, light);
    if (opts.credit) drawCredit(ctx, canvas.width, canvas.height, opts.credit);
    return geo;
  }

  PPS.Mockup = Object.freeze({
    layout,
    render,
    BACKGROUNDS,
    BACKGROUND_IDS,
    FRAMES,
    isLightBackground,
  });
})(window);
