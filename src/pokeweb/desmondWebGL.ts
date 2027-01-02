// WebGL 2 rasterizer for the browser core. The input layout is defined in
// runtime/desmond/webgl.h. All coordinates use the DS top-to-bottom row order,
// including the offscreen framebuffer, so readback requires no vertical flip.
// The WASM vertex stream can reference eight textures per opaque draw.
// Units 0..3 belong to the resolve and display passes. Keep the three fog
// inputs on dedicated units so the display's integer samplers stay valid.
const slots = 8;
const firstUnit = 4;
const densityUnit = firstUnit + slots;
const depthUnit = densityUnit + 1, fogMaskUnit = densityUnit + 2;

const vertex = `#version 300 es
layout(location=0) in vec4 pos;
layout(location=1) in vec2 tex;
layout(location=2) in vec3 col;
layout(location=3) in uint material;
flat out highp int polygon;
uniform vec2 scale;
out vec2 uv;
out vec3 color;
void main() {
  float w = max(pos.w, 1e-8);
  gl_Position = vec4((pos.xy + 8.) * scale - 1., pos.z * 2. - 1., 1.) * w;
  polygon = int(material);
  uv = tex;
  color = col;
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
in vec3 color;
flat in highp int polygon;
uniform highp sampler2D images[${slots}];
uniform int mode, cutoff;
uniform bool wBuffer;
// GLSL ES requires compile-time sampler indices. All textures use the base level.
vec4 sampleImage(int slot) {
  switch(slot) {
    ${Array.from({length: slots}, (_, i) =>
      `case ${i}: return textureLod(images[${i}],uv/vec2(textureSize(images[${i}],0)),0.);`).join("\n")}
    default: return vec4(0.);
  }
}
layout(location=0) out vec4 result;
layout(location=1) out vec4 edge;
layout(location=2) out vec4 fogMask;
void main() {
  int attr = polygon;
  int slot = polygon & 15;
  bool textured = slot < ${slots};
  vec4 t = textured ? floor(sampleImage(slot) * 255. + .5)
                    : vec4(63.,63.,63.,31.);
  vec3 c = clamp(floor(color+.5),0.,63.);
  float a = float((attr >> 16) & 31);
  if ((attr & 48) == 16) {
    if (textured) c = floor((t.rgb*t.a+c*(31.-t.a))/32.);
  } else {
    c = floor(((t.rgb+1.)*(c+1.)-1.)/64.);
    a = floor(((t.a+1.)*(a+1.)-1.)/32.);
  }
  if (a < float(cutoff) || (mode == 1 && a < 31.) || (mode == 2 && a == 31.)) discard;
  float z = wBuffer ? floor(4096. / gl_FragCoord.w) : floor(gl_FragCoord.z * 4194303.) * 4.;
  gl_FragDepth = z / 16777215.;
  result = vec4(c/255., a/31.);
  edge = vec4(float((attr >> 24) & 63), floor(z/65536.), mod(floor(z/256.),256.), mod(z,256.))/255.;
  // The mask always replaces the previous value when its attachment is
  // active, even if color blending is enabled for a translucent fragment.
  fogMask = vec4(float((attr >> 15) & 1),0.,0.,1.);
}`;

const fullscreen = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID==1 ? 3. : -1., gl_VertexID==2 ? 3. : -1., 0., 1.);
}`;

const resolve = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D image, ids, depthImage, fogMask;
uniform highp usampler2D density;
uniform bool drawEdges;
uniform int fogMode;
uniform uvec4 fogColor;
uniform vec4 palette[8];
uniform vec2 background;
out vec4 result;
vec2 info(ivec2 p) {
  vec4 v = floor(texelFetch(ids,p,0)*255.+.5);
  return vec2(v.r, dot(v.gba,vec3(65536.,256.,1.)));
}
void outline(ivec2 p) {
  vec2 here = info(p);
  const ivec2 dirs[4] = ivec2[4](ivec2(1,0),ivec2(0,1),ivec2(-1,0),ivec2(0,-1));
  for(int i=0;i<4;i++){
    ivec2 q=p+dirs[i];
    bool outside = any(lessThan(q,ivec2(0))) || any(greaterThanEqual(q,textureSize(ids,0)));
    vec2 other = outside ? background : info(q);
    if(here.x != other.x && (outside ? here.y < other.y : here.y >= other.y)){
      vec4 mark=palette[int(outside ? here.x : other.x)>>3];
      result.rgb=mix(result.rgb,mark.rgb,result.a==0. ? 1. : mark.a);
      result.a=max(result.a,mark.a);
      break;
    }
  }
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  result = texelFetch(image,p,0);
  if (drawEdges) outline(p);
  if (fogMode != 0 && texelFetch(fogMask,p,0).r > .5) {
    // Use the final depth, including any enabled translucent depth writes.
    // DeSmuME expands the DS density curve to 32768 entries in BeginRender.
    int index = int(round(texelFetch(depthImage,p,0).r * 16777215.)) >> 9;
    uint f = texelFetch(density,ivec2(index & 255,index >> 8),0).r;
    const vec4 units = vec4(255.,255.,255.,31.);
    uvec4 c = uvec4(floor(result * units + .5));
    uvec4 fogged = ((128u - f) * c + f * fogColor) >> 7;
    if (fogMode == 1) result.rgb = vec3(fogged.rgb) / 255.;
    result.a = float(fogged.a) / 31.;
  }
}`;

// BG0 is the DS 3D layer. The native BGR555 screen supplies the result for
// fully transparent fragments. Other fragments blend with the lower layers,
// then with any higher-priority translucent tiles and sprites, in DS order.
const compose = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D scene;
uniform highp usampler2D screenPixels, mask, layers;
uniform int scale, screenScale, height, origin;
uniform bool use3d;
out vec4 result;

uvec3 rgb555(uint c) { return uvec3(c,c>>5,c>>10) & 31u; }
uvec3 brighten(uvec3 c, uint value) {
  return value <= 16u ? c + ((31u-c)*value >> 4) : c - (c*(value-16u) >> 4);
}
void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), height - 1 - (int(gl_FragCoord.y) - origin));
  ivec2 nativePos = p / scale;
  uvec3 c = rgb555(texelFetch(screenPixels, p / screenScale, 0).r);
  if (use3d) {
    uint m = texelFetch(mask, nativePos, 0).r;
    if (m != 0u) {
      uvec4 src = uvec4(texelFetch(scene, p, 0)*255.+.5);
      uint alpha = src.a >> 3;
      if (alpha != 0u) {
        uint op = (m >> 15) & 7u;
        c = src.rgb >> 1;
        if (op == 2u) c = (src.rgb*(alpha+1u) + rgb555(m)*2u*(31u-alpha)) >> 6;
        if (op >= 3u) c = brighten(c, ((m >> 18) & 31u) + (op == 4u ? 16u : 0u));
        int count = int((m >> 23) & 7u);
        for (int i=0; i<count; ++i) {
          uint a = texelFetch(layers, nativePos+ivec2(0,192*i), 0).r;
          c = min(uvec3(31), (rgb555(a)*((a>>16)&31u) + c*(a>>21)) >> 4);
        }
        c = brighten(c, m >> 26);
      }
    }
  }
  result = vec4(vec3((c << 3) | (c >> 2))/255., 1.);
}`;

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? "Shader compilation failed");
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) ?? "WebGL link failed");
  return p;
}

function createDevice(gl: WebGL2RenderingContext) {
  const geometry = program(gl, vertex, fragment);
  const postprocess = program(gl, fullscreen, resolve);
  const uniform = (name: string) => gl.getUniformLocation(geometry, name);
  const post = (name: string) => gl.getUniformLocation(postprocess, name);
  const scale = uniform("scale"), mode = uniform("mode");
  const cutoff = uniform("cutoff"), wBuffer = uniform("wBuffer");
  const palette = post("palette"), background = post("background");
  const drawEdges = post("drawEdges"), fogMode = post("fogMode"), fogColor = post("fogColor");
  const colors = new Float32Array(32);
  gl.useProgram(postprocess);
  gl.uniform1i(post("ids"), 1);
  gl.uniform1i(post("depthImage"), depthUnit);
  gl.uniform1i(post("fogMask"), fogMaskUnit);
  gl.uniform1i(post("density"), densityUnit);
  const target = gl.createFramebuffer(), resolved = gl.createFramebuffer();
  const vertices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  for (const [i, n, offset] of [[0, 4, 0], [1, 2, 16], [2, 3, 24]]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, offset);
  }
  gl.enableVertexAttribArray(3);
  gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_INT, 40, 36);
  gl.disable(gl.DITHER);
  gl.blendEquationSeparate(gl.FUNC_ADD, gl.MAX);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const first = [gl.COLOR_ATTACHMENT0];
  const withEdges = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
  const withFog = [gl.COLOR_ATTACHMENT0, gl.NONE, gl.COLOR_ATTACHMENT2];
  const withBoth = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2];
  const textures = new Map<number, { texture: WebGLTexture; wrap: number; size: number; partialAlpha: boolean }>();
  let allocated = 0;
  function invalidate(ptr: number) {
    const entry = textures.get(ptr);
    if (entry) {
      for (let i = 0; i < slots; ++i) {
        if (bound[i] === entry.texture) bindSlot(i, white);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.deleteTexture(entry.texture);
      allocated -= entry.size;
      textures.delete(ptr);
    }
  }
  function texture() {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    return t;
  }
  // A complete sampler is required even for draws without a texture.
  const white = texture();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([63,63,63,31]));
  gl.useProgram(geometry);
  gl.uniform1iv(uniform("images[0]"), Int32Array.from({ length: slots }, (_, i) => firstUnit + i));
  const bound: WebGLTexture[] = [];
  function bindSlot(slot: number, t: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + firstUnit + slot);
    gl.bindTexture(gl.TEXTURE_2D, t);
    bound[slot] = t;
  }
  for (let i = 0; i < slots; ++i) bindSlot(i, white);
  gl.activeTexture(gl.TEXTURE0 + densityUnit);
  texture();
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, 256, 128);
  gl.activeTexture(gl.TEXTURE0 + depthUnit);
  const depth = texture();
  gl.activeTexture(gl.TEXTURE0 + fogMaskUnit);
  const fogMask = texture();
  gl.activeTexture(gl.TEXTURE0);
  const color = texture(), ids = texture(), output = texture();
  let width = 0, height = 0;
  function resize(w: number, h: number) {
    width = w;
    height = h;
    gl.viewport(0, 0, w, h);
    for (const [fbo, t, attachment] of [[resolved,output,0], [target,color,0], [target,ids,1]] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0+attachment, gl.TEXTURE_2D, t, 0);
    }
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH24_STENCIL8, w, h, 0, gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.bindTexture(gl.TEXTURE_2D, fogMask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, fogMask, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("Incomplete WebGL framebuffer");
  }

  const display = program(gl, fullscreen, compose);
  const location = (name: string) => gl.getUniformLocation(display, name);
  gl.useProgram(display);
  const units = ["screenPixels", "mask", "layers"].map((name, i) => {
    gl.uniform1i(location(name), i + 1);
    return { texture: texture(), width: 0, height: 0 };
  });
  const use3d = location("use3d"), displayScale = location("scale"), screenScale = location("screenScale");
  const origin = location("origin"), displayHeight = location("height");
  function upload(unit: number, w: number, h: number, data: Uint16Array | Uint32Array) {
    const slot = units[unit - 1];
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, slot.texture);
    const format = unit === 1 ? gl.R16UI : gl.R32UI;
    const type = unit === 1 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    if (slot.width !== w || slot.height !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, gl.RED_INTEGER, type, data);
      slot.width = w;
      slot.height = h;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED_INTEGER, type, data);
    }
  }
  // WebGL requires complete samplers even on paths where they are unused.
  upload(2, 1, 1, new Uint32Array(1));
  upload(3, 1, 1, new Uint32Array(1));
  gl.activeTexture(gl.TEXTURE0);
  let postprocessed = false;
  function present(heap: Uint8Array, w: number, main: number, upper: number, upperWidth: number,
                   lower: number, lowerWidth: number, mask: number, layers: number, count: number) {
    const h = w * 3 / 4;
    if (gl.isContextLost()) throw Error("Display context lost");
    if (gl.canvas.width !== w || gl.canvas.height !== 2*h) {
      gl.canvas.width = w;
      gl.canvas.height = 2*h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.useProgram(display);
    gl.uniform1i(displayScale, w / 256);
    gl.uniform1i(displayHeight, h);
    gl.bindTexture(gl.TEXTURE_2D, mask ? (postprocessed ? output : color) : white);
    if (mask) upload(2, 256, 192, new Uint32Array(heap.buffer, mask, 256*192));
    if (count) upload(3, 256, 192*count, new Uint32Array(heap.buffer, layers, 256*192*count));
    for (let i = 0; i < 2; ++i) {
      const y = i ? 0 : h;
      const size = i ? lowerWidth : upperWidth;
      upload(1, size, size*3/4, new Uint16Array(heap.buffer, i ? lower : upper, size*size*3/4));
      gl.viewport(0, y, w, h);
      gl.uniform1i(origin, y);
      gl.uniform1i(use3d, mask && main === i ? 1 : 0);
      gl.uniform1i(screenScale, w / size);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, width, height);
  }

  // A3I5 and A5I3 textures can contain partial alpha, but some only
  // use the endpoints. Inspect the decoded RGBA6665 once per upload.
  function hasPartialAlpha(heap: Uint8Array, ptr: number, size: number) {
    for (let i = ptr + 3; i < ptr + size; i += 4) {
      if (heap[i] !== 0 && heap[i] !== 31) return true;
    }
    return false;
  }

  function submit(heap: Uint8Array, w: number, h: number, clear: number, z: number, flags: number,
                  alpha: number, data: number, bytes: number, batches: number, count: number, edges: number, clearId: number,
                  fogTable = 0, fog = 0) {
    if (w !== width || h !== height) resize(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.useProgram(geometry);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.STENCIL_TEST);
    gl.depthMask(true);
    const attachments = fogTable ? (edges ? withBoth : withFog) : (edges ? withEdges : first);
    gl.drawBuffers(attachments);
    gl.clearBufferfv(gl.COLOR, 0, [(clear&255)/255, (clear>>8&255)/255, (clear>>16&255)/255, (clear>>>24)/31]);
    if (edges) gl.clearBufferfv(gl.COLOR, 1, [clearId/255, (z>>16)/255, (z>>8&255)/255, (z&255)/255]);
    if (fogTable) gl.clearBufferfv(gl.COLOR, 2, [(flags>>2)&1, 0, 0, 1]);
    gl.clearBufferfi(gl.DEPTH_STENCIL, 0, z/16777215, clear>>>24 ? 65 : 0);
    gl.uniform2f(scale, 1/(8*w), 1/(8*h));
    gl.uniform1i(cutoff, Math.max(1,alpha));
    gl.uniform1i(wBuffer, flags&1);
    if (bytes) gl.bufferData(gl.ARRAY_BUFFER, heap, gl.STREAM_DRAW, data, bytes);
    const list = new Uint32Array(heap.buffer, batches, count*6);
    // Consecutive opaque draws share depth, blend and stencil state.
    // Reset the cache at the start of every scene, after composition.
    let start = 0, slot = 0, lastMode = -1;
    let opaqueState = false;
    const wrapping = (mask: number) => !(mask&1) ? gl.CLAMP_TO_EDGE : mask&4 ? gl.MIRRORED_REPEAT : gl.REPEAT;
    for (let i = 0; i < list.length; i += 6) {
      const ptr = list[i], tw = list[i+1], th = list[i+2], param = list[i+3], a = list[i+4], n = list[i+5];
      const format = param>>26&7;
      const alphaTexture = format === 1 || format === 6;
      let partial = false;
      if (ptr) {
        let entry = textures.get(ptr);
        if (!entry) {
          const size = tw*th*4;
          // Only evict textures outside the draw being assembled.
          if (allocated+size > 32*1024*1024) {
            for (const [key, candidate] of textures) {
              const unit = bound.indexOf(candidate.texture);
              if (unit >= 0 && unit < slot) continue;
              invalidate(key);
              if (allocated+size <= 32*1024*1024) break;
            }
          }
          gl.activeTexture(gl.TEXTURE0 + firstUnit + slot);
          entry = { texture: texture(), wrap: -1, size, partialAlpha: alphaTexture && hasPartialAlpha(heap, ptr, size) };
          bound[slot] = entry.texture;
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, heap, ptr);
          textures.set(ptr, entry);
          allocated += size;
        }
        partial = entry.partialAlpha;
        const wrap = param>>16&15;
        if (bound[slot] !== entry.texture) bindSlot(slot, entry.texture);
        if (wrap !== entry.wrap) {
          gl.activeTexture(gl.TEXTURE0 + firstUnit + slot);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapping(wrap));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapping(wrap>>1));
          entry.wrap = wrap;
        }
      }
      // Zero-count entries supply more texture bindings for this draw.
      // The last entry gives the total vertex count, in DS polygon order.
      if (!n) {
        ++slot;
        continue;
      }
      slot = 0;
      const opaque = (a>>16&31) === 31;
      const mixed = partial && !(a&16) && alpha < 31;
      if (opaque) {
        if (!opaqueState) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.stencilFunc(gl.ALWAYS, 65, 255);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          opaqueState = true;
        }
        const pass = mixed ? 1 : 0;
        if (pass !== lastMode) gl.uniform1i(mode, pass);
        lastMode = pass;
        gl.drawArrays(gl.TRIANGLES, start, n);
      }
      if (!opaque || mixed) {
        // Translucent pixels keep the opaque ID and AND their fog flag
        // with the destination. Only a disabled flag can change the mask.
        if (edges || fogTable) gl.drawBuffers(fogTable && !(a&0x8000) ? withFog : first);
        opaqueState = false;
        if (lastMode !== 2) gl.uniform1i(mode, 2);
        lastMode = 2;
        gl.depthMask(false);
        // DS blending copies a fragment over transparent pixels, and rejects
        // repeated translucent fragments with the same polygon ID.
        if (!(clear>>>24) && (flags&2)) {
          gl.disable(gl.BLEND);
          gl.stencilFunc(gl.EQUAL, 0, 255);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
          gl.drawArrays(gl.TRIANGLES, start, n);
        }
        if (flags&2) gl.enable(gl.BLEND);
        gl.depthMask(!!(a&2048));
        gl.stencilFunc(gl.NOTEQUAL, (a>>24&63)+1, 255);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        gl.drawArrays(gl.TRIANGLES, start, n);
        if (edges || fogTable) gl.drawBuffers(attachments);
      }
      start += n;
    }
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    postprocessed = !!(edges || fogTable);
    if (postprocessed) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
      gl.useProgram(postprocess);
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ids);
      gl.uniform1i(drawEdges, edges ? 1 : 0);
      if (edges) {
        for (let i=0;i<32;i++) colors[i] = heap[edges+i] / (i%4===3 ? 31 : 255);
        gl.uniform4fv(palette, colors);
        gl.uniform2f(background, clearId, z);
      }
      gl.uniform1i(fogMode, fogTable ? (flags&8 ? 2 : 1) : 0);
      if (fogTable) {
        gl.activeTexture(gl.TEXTURE0 + densityUnit);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 128, gl.RED_INTEGER, gl.UNSIGNED_BYTE, heap, fogTable);
        gl.uniform4ui(fogColor, fog&63, (fog>>8)&63, (fog>>16)&63, (fog>>>24)&31);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
    }
  }
  function finish(heap: Uint8Array, dest: number, bytes: number) {
    if (bytes !== width*height*4 || gl.isContextLost()) throw Error("WebGL readback unavailable");
    // Only CPU consumers (e.g. display capture and save states) need pixels.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, postprocessed ? resolved : target);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, heap, dest);
  }
  return { submit, finish, invalidate, present, canvas: gl.canvas };
}

export class DesmondWebGL {
  enabled = false;
  gen5 = false;
  presented = 0;
  readbacks = 0;
  get canCompose() { return this.enabled && this.gen5 && !!this.device; }
  get canvas() { return this.device?.canvas; }
  submitted = 0;
  completed = 0;
  private device?: ReturnType<typeof createDevice>;

  constructor(private readonly onFailure: (message: string) => void, private readonly output?: OffscreenCanvas) {}

  private fail(error: unknown) {
    this.enabled = false;
    this.onFailure(String(error));
    return 0;
  }

  invalidate(ptr: number) {
    this.device?.invalidate(ptr);
  }

  submit(...args: Parameters<ReturnType<typeof createDevice>["submit"]>) {
    try {
      if (!this.device) {
        const canvas = this.output ?? document.createElement("canvas");
        const gl = canvas.getContext("webgl2", { antialias: false, failIfMajorPerformanceCaveat: true });
        if (!gl) throw Error("WebGL 2 unavailable");
        canvas.addEventListener("webglcontextlost", () => {
          this.device = undefined;
          this.fail("WebGL context lost");
        });
        this.device = createDevice(gl);
      }
      this.device.submit(...args);
      this.submitted++;
      return 1;
    } catch (error) {
      return this.fail(error);
    }
  }

  present(...args: Parameters<ReturnType<typeof createDevice>["present"]>) {
    try {
      if (!this.device) return 0;
      this.device.present(...args);
      this.presented++;
      this.completed = this.submitted;
      return 1;
    } catch (error) {
      return this.fail(error);
    }
  }

  finish(...args: Parameters<ReturnType<typeof createDevice>["finish"]>) {
    try {
      if (!this.device) return 0;
      this.device.finish(...args);
      this.readbacks++;
      this.completed = this.submitted;
      return 1;
    } catch (error) {
      return this.fail(error);
    }
  }
}
