import type { PhotorealConfig, PhotorealStylePreset } from '../types/studio';

export const DEFAULT_PHOTOREAL_CONFIG: PhotorealConfig = {
  provider: 'local-stylized',
  apiKey: '',
  endpointUrl: '',
  stylePreset: 'hk-daylight-aerial',
};

export const PHOTOREAL_PRESETS: Record<
  PhotorealStylePreset,
  { label: string; shortDesc: string; prompt: string; gradeCss: string; tintRgba: string }
> = {
  'hk-daylight-aerial': {
    label: 'HK Daylight Aerial',
    shortDesc: 'Crisp sunlit Hong Kong urban photography, lush tropical greenery, glass & concrete',
    prompt:
      'Photorealistic architectural drone aerial photograph in Hong Kong, crisp morning sunlight, lush subtropical trees and landscaped podium gardens, curtain-wall glass and warm limestone facades, realistic shadows, 8k architectural competition visualization, strictly preserve building geometry and heights.',
    gradeCss: 'contrast(1.08) saturate(1.14) brightness(1.03)',
    tintRgba: 'rgba(255, 248, 232, 0.08)',
  },
  'terracotta-campus-dusk': {
    label: 'Terracotta Campus Dusk',
    shortDesc: 'Golden-hour institutional campus with terracotta fins & glowing interior glazing',
    prompt:
      'Photorealistic golden-hour architectural photograph of a modern university campus in Hong Kong, warm terracotta horizontal sun-shading fins, glowing warm interior lights through floor-to-ceiling glazing, lush green courtyards, blue-hour sky, competition presentation quality, strictly preserve massing geometry.',
    gradeCss: 'contrast(1.12) saturate(1.18) sepia(0.14) brightness(0.96)',
    tintRgba: 'rgba(245, 158, 11, 0.12)',
  },
  'eye-level-streetscape': {
    label: 'Eye-Level Streetscape',
    shortDesc: 'Human-scale street view with active retail frontage, pedestrians & tree-lined plaza',
    prompt:
      'Photorealistic architectural street-level photograph, active retail podium, shaded colonnade, mature street trees, pedestrians, realistic paving and reflections, soft daylight, strictly preserve building massing silhouette.',
    gradeCss: 'contrast(1.06) saturate(1.1) brightness(1.01)',
    tintRgba: 'rgba(226, 232, 240, 0.06)',
  },
  'architectural-clay-model': {
    label: 'Balsa & Clay Study Model',
    shortDesc: 'Studio-lit matte museum architectural competition model with soft shadows',
    prompt:
      'Studio photograph of a museum-grade white architectural massing model in matte basswood, frosted acrylic, and warm plaster on a clean architectural base, soft studio diffused lighting, shallow depth of field, ultra-clean competition presentation.',
    gradeCss: 'grayscale(0.65) contrast(1.1) brightness(1.05)',
    tintRgba: 'rgba(248, 250, 252, 0.14)',
  },
  'minimalist-scandi-sun': {
    label: 'Nordic Daylight Render',
    shortDesc: 'Bright clean Scandinavian urban visualization with timber, brick & soft foliage',
    prompt:
      'Photorealistic Nordic architectural visualization, clean timber and light brick facades, soft northern sunlight, crisp blue sky, green courtyards and pedestrian paths, Hektar-grade urban masterplan rendering, strictly preserve exact building footprints and heights.',
    gradeCss: 'contrast(1.05) saturate(1.04) brightness(1.04)',
    tintRgba: 'rgba(219, 234, 254, 0.08)',
  },
};

export function buildArchitecturalRenderPrompt(
  presetId: PhotorealStylePreset,
  meta: { siteName: string; scenarioName: string; far: number; buildingCount: number }
): string {
  const preset = PHOTOREAL_PRESETS[presetId] ?? PHOTOREAL_PRESETS['hk-daylight-aerial'];
  return `${preset.prompt} Project: ${meta.siteName} (${meta.scenarioName}), ${meta.buildingCount} buildings, Plot Ratio ${meta.far.toFixed(2)}.`;
}

async function applyLocalArchitecturalComposite(
  dataUrl: string,
  presetId: PhotorealStylePreset,
  meta: { siteName: string; scenarioName: string; far: number }
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  const preset = PHOTOREAL_PRESETS[presetId] ?? PHOTOREAL_PRESETS['hk-daylight-aerial'];
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.width || 1280;
        const h = img.height || 720;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }

        ctx.filter = preset.gradeCss;
        ctx.drawImage(img, 0, 0, w, h);
        ctx.filter = 'none';

        // Atmospheric color tint
        ctx.fillStyle = preset.tintRgba;
        ctx.fillRect(0, 0, w, h);

        // Subtle architectural framing gradient at bottom + crisp presentation caption bar
        const grad = ctx.createLinearGradient(0, h * 0.84, 0, h);
        grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
        grad.addColorStop(1, 'rgba(15, 23, 42, 0.62)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, h * 0.84, w, h * 0.16);

        ctx.fillStyle = '#ffffff';
        ctx.font = `600 ${Math.max(13, Math.round(h * 0.022))}px Inter, system-ui, sans-serif`;
        ctx.fillText(
          `${meta.siteName} · ${meta.scenarioName} (PR ${meta.far.toFixed(2)})`,
          22,
          h - 22
        );
        ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
        ctx.font = `500 ${Math.max(11, Math.round(h * 0.016))}px Inter, system-ui, sans-serif`;
        ctx.fillText(preset.label, 22, h - 6);

        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export interface PhotorealRenderResult {
  dataUrl: string;
  providerUsed: string;
  presetLabel: string;
  note: string;
}

/**
 * Turn a live 3D viewport capture (+ optional depth pass) into a styled or AI-synthesized
 * photorealistic architectural render via Local Stylizer, Gemini Image, ComfyUI/A1111, or OpenAI.
 */
export async function renderArchitecturalView(
  beautyDataUrl: string,
  config: PhotorealConfig,
  meta: { siteName: string; scenarioName: string; far: number; buildingCount: number },
  depthDataUrl?: string
): Promise<PhotorealRenderResult> {
  const preset = PHOTOREAL_PRESETS[config.stylePreset] ?? PHOTOREAL_PRESETS['hk-daylight-aerial'];
  const fullPrompt = buildArchitecturalRenderPrompt(config.stylePreset, meta);

  // 1. Gemini Image Generation (BYOK)
  if (config.provider === 'gemini-image' && config.apiKey) {
    try {
      const b64 = beautyDataUrl.replace(/^data:image\/\w+;base64,/, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp-image-generation:generateContent?key=${encodeURIComponent(config.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: fullPrompt },
                { inlineData: { mimeType: 'image/png', data: b64 } },
              ],
            },
          ],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
            };
          }>;
        };
        const imgPart = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          const mime = imgPart.inlineData.mimeType || 'image/png';
          return {
            dataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
            providerUsed: 'Gemini Photoreal',
            presetLabel: preset.label,
            note: 'Synthesized via Gemini Image API',
          };
        }
      }
    } catch {
      // Fall through to local compositor cleanly
    }
  }

  // 2. Local ComfyUI / Automatic1111 ControlNet Bridge (or Companion Server /api/render)
  if (config.provider === 'comfyui' && config.endpointUrl) {
    try {
      const res = await fetch(config.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: fullPrompt,
          init_images: [beautyDataUrl],
          depth_image: depthDataUrl,
          denoising_strength: 0.55,
          steps: 24,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { images?: string[]; dataUrl?: string };
        const imgOut = json.dataUrl || (json.images?.[0] ? `data:image/png;base64,${json.images[0]}` : null);
        if (imgOut) {
          return {
            dataUrl: imgOut,
            providerUsed: 'ComfyUI / Local SD',
            presetLabel: preset.label,
            note: 'Synthesized via local ComfyUI/SD endpoint',
          };
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 3. Built-in Offline Architectural Studio Stylizer (zero latency, zero credits)
  const stylized = await applyLocalArchitecturalComposite(beautyDataUrl, config.stylePreset, meta);
  return {
    dataUrl: stylized,
    providerUsed: 'Studio Stylizer (Local)',
    presetLabel: preset.label,
    note:
      config.provider === 'local-stylized'
        ? 'Rendered locally with architectural grade & title plate'
        : 'External render endpoint unreachable — used local architectural stylizer fallback',
  };
}
