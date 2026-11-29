// Runtime GPU & WebGL shader capability detection with clean fallbacks for
// software rasterizers (SwiftShader/llvmpipe) or constrained WebGL contexts.
export function defaultShaderCaps() {
  return {
    isWebGL2: false,
    software: false,
    advanced: false,
    hdrPost: false,
    pcfSoftShadows: false,
    anisotropy: 4,
    maxTextureSize: 4096,
  };
}

export function detectShaderCaps(renderer) {
  if (!renderer?.getContext) return defaultShaderCaps();
  const gl = renderer.getContext();
  const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
  const gpuInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = gpuInfo ? String(gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL) || '') : '';
  const software = /SwiftShader|llvmpipe|softpipe|software rasterizer/i.test(rendererName);
  const hasFloatRT = Boolean(
    gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'),
  );
  const maxAniso = renderer.capabilities?.getMaxAnisotropy?.() || 4;
  const maxTextureSize = renderer.capabilities?.maxTextureSize || 4096;
  const advanced = isWebGL2 && !software;
  return {
    isWebGL2,
    software,
    advanced,
    hdrPost: advanced && hasFloatRT,
    pcfSoftShadows: advanced,
    anisotropy: software ? 2 : Math.min(8, Math.max(4, maxAniso)),
    maxTextureSize,
  };
}
