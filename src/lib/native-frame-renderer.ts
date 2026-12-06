import {
  nativeSampleAt,
  type NativeFrameProgram,
} from "@contracts/native-frame-program";
import { nativeMattes } from "@contracts/native-motion-mattes";
import type { NativeMatteFrame } from "./native-matte-reader";

export type NativeImageInput =
  TexImageSource | { width: number; height: number; pixels: Float32Array };
const vertex = `#version 300 es
in vec2 position;
void main(){gl_Position=vec4(position,0.,1.);}`;
const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D imageA;
uniform sampler2D imageB;
uniform sampler2D maskSheet;
uniform vec4 maskRegion;
uniform vec2 maskScale;
uniform vec2 size;
uniform int operation;
uniform float weight;
uniform float softness;
uniform vec2 center;
uniform vec2 pivot;
uniform vec2 scales;
uniform float angle;
uniform int edges;
uniform bool nearestTransform;
uniform vec4 cropEdges;
uniform vec4 fillColor;
uniform int fillShape;
uniform float fillBorder;
uniform vec2 fillWrite;
uniform int shutterCount;
uniform vec4 shutterX[21];
uniform vec3 shutterY[21];
out vec4 result;
int modulo(int p,int n){return ((p%n)+n)%n;}
ivec2 mapped(ivec2 p){
  ivec2 n=ivec2(size);
  if(edges==1)return ivec2(modulo(p.x,n.x),modulo(p.y,n.y));
  if(edges==3){ivec2 q=ivec2(modulo(p.x,2*n.x),modulo(p.y,2*n.y));return min(q,2*n-q-1);}
  return clamp(p,ivec2(0),n-1);
}
vec4 pixel(ivec2 p){
  if(edges==0&&(p.x<0||p.y<0||p.x>=int(size.x)||p.y>=int(size.y)))return vec4(0.);
  return texelFetch(imageA,mapped(p),0);
}
float cubic(float x){
  x=abs(x);
  if(x<=1.)return (1.5*x-2.5)*x*x+1.;
  if(x<2.)return ((-.5*x+2.5)*x-4.)*x+2.;
  return 0.;
}
vec4 sampleImage(vec2 p){
  ivec2 base=ivec2(floor(p));vec2 f=fract(p);vec4 sum=vec4(0.);
  for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++)
    sum+=pixel(base+ivec2(x,y))*cubic(float(x)-f.x)*cubic(float(y)-f.y);
  return sum;
}
vec4 sampleTransform(vec2 p){
  return nearestTransform?pixel(ivec2(floor(p+.5))):sampleImage(p);
}
vec4 sampleLinear(vec2 p){
  ivec2 base=ivec2(floor(p));vec2 f=fract(p);
  return mix(mix(pixel(base),pixel(base+ivec2(1,0)),f.x),
             mix(pixel(base+ivec2(0,1)),pixel(base+ivec2(1,1)),f.x),f.y);
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  if(operation==6){
    vec3 pos=vec3(gl_FragCoord.xy,1.);
    vec4 total=vec4(0.);
    for(int i=0;i<21;i++){
      if(i>=shutterCount)break;
      if(shutterX[i].w>0.)
        total+=sampleTransform(vec2(dot(shutterX[i].xyz,pos),dot(shutterY[i],pos)));
    }
    result=total/float(shutterCount);
    return;
  }
  if(operation==0){result=texelFetch(imageA,ivec2(p.x,int(size.y)-1-p.y),0);return;}
  if(operation==7){vec4 src=texelFetch(imageA,p,0);result=vec4(src.rgb*weight,src.a);return;}
  if(operation==10){
    float block=weight*size.x;
    if(block<=1.){result=texelFetch(imageA,p,0);return;}
    vec2 origin=vec2(size.x,0.);
    vec2 sampleAt=(floor((gl_FragCoord.xy-origin)/block)+.5)*block+origin;
    result=sampleImage(sampleAt-.5);return;
  }
  if(operation==8||operation==9){
    if(abs(weight)<1e-6){result=texelFetch(imageA,p,0);return;}
    vec2 ray=gl_FragCoord.xy-size*.5;
    if(operation==9)ray=vec2(cos(angle),-sin(angle))*size.x;
    vec4 sum=vec4(0.);
    for(int i=0;i<16;i++){
      float t=float(i)/15.;
      vec2 at=vec2(p)-ray*weight*(operation==9?t-.5:t);
      sum+=sampleLinear(at);
    }
    result=sum/16.;return;
  }
  if(operation==1){result=mix(texelFetch(imageA,p,0),texelFetch(imageB,p,0),weight);return;}
  if(operation==14){
    vec3 mapColor=texelFetch(maskSheet,p,0).rgb;
    float luminance=dot(mapColor,vec3(.2126,.7152,.0722));
    float amount=softness==0.?1.-step(weight,luminance)
      :clamp((weight*(1.+softness)-luminance)/softness,0.,1.);
    if(weight<=0.)amount=0.;
    if(weight>=1.)amount=1.;
    result=mix(texelFetch(imageA,p,0),texelFetch(imageB,p,0),amount);return;
  }
  if(operation==15){
    vec2 aspect=vec2(1.,size.y/size.x);
    vec2 start=vec2(center.x,1.-center.y);
    vec2 end=vec2(pivot.x,1.-pivot.y);
    vec2 vector=(end-start)*aspect;
    vec2 at=(gl_FragCoord.xy/size-start)*aspect;
    float gray=fract(dot(at,vector)/max(dot(vector,vector),1e-12)-weight);
    result=vec4(vec3(gray),1.);return;
  }
  if(operation==16){
    vec3 field=texelFetch(maskSheet,p,0).rgb;
    float luminance=dot(field,vec3(.2126,.7152,.0722));
    vec2 origin=(size-1.)*.5;
    result=sampleLinear(mix(vec2(p),origin,weight*luminance));return;
  }
  if(operation==5){
    vec2 uv=(gl_FragCoord.xy/size-.5)*maskScale+.5;
    uv=1.-abs(mod(uv,2.)-1.);
    vec2 local=clamp(uv*maskRegion.zw,vec2(.5),maskRegion.zw-.5);
    float matte=texture(maskSheet,(maskRegion.xy+local)/vec2(textureSize(maskSheet,0))).r;
    result=mix(texelFetch(imageA,p,0),texelFetch(imageB,p,0),weight>0.5?matte:1.-matte);return;
  }
  // Fusion Normal/Over uses premultiplied foreground + background*(1-alpha).
  // Blend mixes the finished composite back against its background input.
  if(operation==3){vec4 bg=texelFetch(imageA,p,0),fg=texelFetch(imageB,p,0);result=mix(bg,fg+bg*(1.-fg.a),weight);return;}
  if(operation==11){
    vec4 bg=texelFetch(imageA,p,0),fg=texelFetch(imageB,p,0);
    result=mix(bg,fg*bg.a,weight);return;
  }
  if(operation==13){
    float coverage=1.;
    if(fillShape!=0){
      vec2 d=gl_FragCoord.xy-vec2(center.x,1.-center.y)*size;
      float c=cos(angle),s=sin(angle);
      vec2 q=vec2(c*d.x-s*d.y,s*d.x+c*d.y);
      vec2 halfExtent=scales*(fillShape==2?vec2(size.x):size)*.5;
      vec2 normalized=q/max(halfExtent,vec2(.0001));
      float ellipse=length(normalized);
      float distanceToEdge;
      if(fillShape==1){
        vec2 edge=abs(q)-halfExtent;
        distanceToEdge=length(max(edge,0.))+min(max(edge.x,edge.y),0.);
      }else{
        distanceToEdge=(ellipse-1.)*min(halfExtent.x,halfExtent.y);
      }
      if(fillBorder>=0.){
        distanceToEdge=abs(distanceToEdge);
        if(fillShape==2&&fillWrite.y<1.){
          float turn=atan(-normalized.y,normalized.x)/6.28318530718;
          if(fract(turn-fillWrite.x)>fillWrite.y){
            vec2 pathAngles=vec2(fillWrite.x,fillWrite.x+fillWrite.y)*6.28318530718;
            vec2 a=vec2(cos(pathAngles.x),-sin(pathAngles.x))*halfExtent;
            vec2 b=vec2(cos(pathAngles.y),-sin(pathAngles.y))*halfExtent;
            distanceToEdge=min(length(q-a),length(q-b));
          }
        }
        distanceToEdge-=fillBorder*size.x*.5;
      }
      float antialias=max(.5,fwidth(distanceToEdge)*.5);
      coverage=1.-smoothstep(-antialias,antialias,distanceToEdge);
      if(min(halfExtent.x,halfExtent.y)<=0.)coverage=0.;
    }
    float opacity=fillColor.a*coverage;
    result=vec4(fillColor.rgb*opacity,opacity);return;
  }
  if(operation==4){
    // Crop removes picture; it never scales or stretches the retained region.
    // Pixel area coverage preserves fractional authored crop edges and alpha.
    vec2 lo=vec2(cropEdges.x,cropEdges.z)*size;
    vec2 hi=(vec2(1.)-vec2(cropEdges.y,cropEdges.w))*size;
    vec2 coverage=max(vec2(0.),min(vec2(p)+1.,hi)-max(vec2(p),lo));
    result=texelFetch(imageA,p,0)*coverage.x*coverage.y;return;
  }
  if(abs(scales.x)<1e-8||abs(scales.y)<1e-8){result=vec4(0.);return;}
  // Textures retain top-down source rows. Native positive angles turn counter-clockwise.
  // Center translates the picture. Pivot is the point about which size and
  // rotation act; moving it alone leaves an identity transform unchanged.
  vec2 anchor=vec2(pivot.x,1.-pivot.y)*size;
  vec2 shift=vec2(center.x-.5,.5-center.y)*size;
  vec2 d=gl_FragCoord.xy-anchor-shift;
  float c=cos(angle),s=sin(angle);
  vec2 source=vec2((c*d.x-s*d.y)/scales.x,(s*d.x+c*d.y)/scales.y)
    +anchor-.5;
  result=sampleTransform(source);
}`;
/** Shared browser/export frame renderer. Float intermediates preserve native
 * overshoot and dissolve math; only the displayed/encoded frame is clamped.
 * Input/output RGBA is premultiplied; transparent edges remain transparent. */
export function createNativeFrameRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number
) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192))
    throw new Error("Invalid native render dimensions");
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: true,
  }) as WebGL2RenderingContext | null;
  if (!gl || !gl.getExtension("EXT_color_buffer_float"))
    throw new Error("This browser cannot render floating-point effects");
  if (
    width > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
    height > gl.getParameter(gl.MAX_TEXTURE_SIZE)
  )
    throw new Error("Native effect exceeds GPU texture size");
  const shader = (kind: number, source: string) => {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(`Native renderer shader failed: ${error}`);
    }
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, vertex),
    fs = shader(gl.FRAGMENT_SHADER, fragment);
  const pipeline = gl.createProgram()!;
  gl.attachShader(pipeline, vs);
  gl.attachShader(pipeline, fs);
  gl.linkProgram(pipeline);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(pipeline, gl.LINK_STATUS))
    throw new Error("Native renderer shader could not link");
  gl.useProgram(pipeline);
  const buffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW
  );
  const position = gl.getAttribLocation(pipeline, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(
    [
      "imageA",
      "imageB",
      "maskSheet",
      "maskRegion",
      "maskScale",
      "size",
      "operation",
      "weight",
      "softness",
      "center",
      "pivot",
      "scales",
      "angle",
      "edges",
      "nearestTransform",
      "cropEdges",
      "fillColor",
      "fillShape",
      "fillBorder",
      "fillWrite",
      "shutterCount",
      "shutterX[0]",
      "shutterY[0]",
    ].map(n => [n, gl.getUniformLocation(pipeline, n)])
  );
  gl.uniform1i(uniforms.imageA, 0);
  gl.uniform1i(uniforms.imageB, 1);
  gl.uniform1i(uniforms.maskSheet, 1);
  gl.uniform2f(uniforms.size, width, height);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.viewport(0, 0, width, height);
  const shutterX = new Float32Array(21 * 4);
  const shutterY = new Float32Array(21 * 3);
  const textures = new Map<string, WebGLTexture>(),
    framebuffers = new Map<string, WebGLFramebuffer>();
  let disposed = false,
    output: string | undefined;
  let maskTexture: WebGLTexture | null = null;
  let previousSheet: ImageBitmap | undefined;
  const texture = (id: string) => {
    let t = textures.get(id);
    if (t) return t;
    t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      width,
      height,
      0,
      gl.RGBA,
      gl.FLOAT,
      null
    );
    textures.set(id, t);
    return t;
  };
  const framebuffer = (id: string) => {
    let f = framebuffers.get(id);
    if (f) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      return f;
    }
    f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture(id),
      0
    );
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error("Native effect framebuffer is incomplete");
    framebuffers.set(id, f);
    return f;
  };
  const bind = (id: string, unit: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture(id));
  };
  return {
    render(
      program: NativeFrameProgram,
      inputs: [NativeImageInput, NativeImageInput],
      frame: number,
      matte?: NativeMatteFrame
    ) {
      if (disposed || gl.isContextLost())
        throw new Error("Native effect renderer is unavailable");
      if (width * height * (program.nodes.length + 2) > 64_000_000)
        throw new Error("Native effect exceeds this renderer's memory limit");
      const needed = new Set([
        ...program.inputs,
        ...program.nodes.map(n => n.id),
      ]);
      for (const [id, t] of textures)
        if (!needed.has(id)) {
          gl.deleteTexture(t);
          textures.delete(id);
          const f = framebuffers.get(id);
          if (f) gl.deleteFramebuffer(f);
          framebuffers.delete(id);
        }
      gl.useProgram(pipeline);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      inputs.forEach((input, index) => {
        bind(`input-${index}`, 0);
        if ("pixels" in input) {
          if (
            input.width !== width ||
            input.height !== height ||
            input.pixels.length !== width * height * 4
          )
            throw new Error("Native input dimensions do not match");
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            0,
            0,
            width,
            height,
            gl.RGBA,
            gl.FLOAT,
            input.pixels
          );
        } else {
          const w =
            "videoWidth" in input
              ? input.videoWidth
              : "naturalWidth" in input
                ? input.naturalWidth
                : "displayWidth" in input
                  ? input.displayWidth
                  : input.width;
          const h =
            "videoHeight" in input
              ? input.videoHeight
              : "naturalHeight" in input
                ? input.naturalHeight
                : "displayHeight" in input
                  ? input.displayHeight
                  : input.height;
          if (w !== width || h !== height)
            throw new Error(
              "Native input must be composed at the output size first"
            );
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.FLOAT, input);
        }
      });
      for (const node of program.nodes) {
        framebuffer(node.id);
        // A map sampler from the last frame may reference this node's output.
        // Alias the spare sampler to a normal input until a map is used.
        gl.uniform1i(uniforms.maskSheet, 1);
        if (node.kind === "pixelCut") {
          const s = node.samples[Math.floor(Math.max(0, Math.min(program.frames - 1, frame)))];
          const input = s.incoming ? node.b : node.a;
          bind(input, 0);
          bind(input, 1);
          gl.uniform1i(uniforms.edges, 2);
          gl.uniform1i(uniforms.operation, 10);
          gl.uniform1f(uniforms.weight, s.block);
        } else if (node.kind === "directionalBlur") {
          const s = nativeSampleAt(node.samples, frame);
          bind(node.input, 0);
          bind(node.input, 1);
          gl.uniform1i(uniforms.edges, 2);
          gl.uniform1i(uniforms.operation, 9);
          gl.uniform1f(uniforms.weight, s.length);
          gl.uniform1f(uniforms.angle, s.angle * Math.PI / 180);
        } else if (node.kind === "radialBlur") {
          bind(node.input, 0);
          bind(node.input, 1);
          gl.uniform1i(uniforms.edges, 2);
          gl.uniform1i(uniforms.operation, 8);
          gl.uniform1f(uniforms.weight, nativeSampleAt(node.samples, frame).strength);
        } else if (node.kind === "gain") {
          bind(node.input, 0);
          bind(node.input, 1);
          gl.uniform1i(uniforms.operation, 7);
          gl.uniform1f(uniforms.weight, nativeSampleAt(node.samples, frame).gain);
        } else if (node.kind === "linearGradient") {
          const sample = nativeSampleAt(node.samples, frame);
          bind("input-0", 0);
          bind("input-0", 1);
          gl.uniform1i(uniforms.operation, 15);
          gl.uniform2fv(uniforms.center, sample.start);
          gl.uniform2fv(uniforms.pivot, sample.end);
          gl.uniform1f(uniforms.weight, sample.offset);
        } else if (node.kind === "radialDisplace") {
          bind(node.input, 0);
          bind(node.input, 1);
          bind(node.map, 2);
          gl.uniform1i(uniforms.maskSheet, 2);
          gl.uniform1i(uniforms.edges, 2);
          gl.uniform1i(uniforms.operation, 16);
          gl.uniform1f(uniforms.weight, nativeSampleAt(node.samples, frame).amount);
        } else if (node.kind === "matte") {
          if (!matte) throw new Error("The authored transition mask is missing");
          bind(node.a, 0);
          bind(node.b, 1);
          gl.activeTexture(gl.TEXTURE2);
          if (!maskTexture) {
            maskTexture = gl.createTexture();
            if (!maskTexture) throw new Error("The transition mask texture could not be allocated");
            gl.bindTexture(gl.TEXTURE_2D, maskTexture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          }
          gl.bindTexture(gl.TEXTURE_2D, maskTexture);
          if (previousSheet !== matte.sheet) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, matte.sheet);
            previousSheet = matte.sheet;
          }
          gl.uniform1i(uniforms.maskSheet, 2);
          gl.uniform1i(uniforms.operation, 5);
          const source = nativeMattes[node.matteId];
          gl.uniform1f(uniforms.weight, source.inverted ? 1 : 0);
          gl.uniform2f(uniforms.maskScale, source.mirrorCanvas ? source.mirrorCanvas[0] / source.width : 1,
            source.mirrorCanvas ? source.mirrorCanvas[1] / source.height : 1);
          gl.uniform4f(uniforms.maskRegion, matte.left, matte.top, matte.width, matte.height);
        } else if (node.kind === "shapeFill") {
          const sample = nativeSampleAt(node.samples, frame);
          bind("input-0", 0);
          bind("input-0", 1);
          gl.uniform1i(uniforms.operation, 13);
          gl.uniform1i(uniforms.fillShape, node.shape === "frame" ? 0 : node.shape === "rectangle" ? 1 : 2);
          gl.uniform4fv(uniforms.fillColor, sample.rgba);
          gl.uniform2fv(uniforms.center, sample.center);
          gl.uniform2fv(uniforms.scales, sample.extent);
          gl.uniform1f(uniforms.angle, sample.angle * Math.PI / 180);
          gl.uniform1f(uniforms.fillBorder, sample.border ?? -1);
          gl.uniform2fv(uniforms.fillWrite, sample.write);
        } else if (node.kind === "lumaMix") {
          const sample = nativeSampleAt(node.samples, frame);
          bind(node.a, 0);
          bind(node.b, 1);
          bind(node.map, 2);
          gl.uniform1i(uniforms.maskSheet, 2);
          gl.uniform1i(uniforms.operation, 14);
          gl.uniform1f(uniforms.weight, sample.mix);
          gl.uniform1f(uniforms.softness, sample.softness);
        } else if (node.kind === "mix" || node.kind === "over" || node.kind === "in") {
          bind(node.a, 0);
          bind(node.b, 1);
          gl.uniform1i(uniforms.operation, { mix: 1, over: 3, in: 11 }[node.kind]);
          gl.uniform1f(
            uniforms.weight,
            nativeSampleAt(node.samples, frame).mix
          );
        } else if (node.kind === "crop") {
          const s = nativeSampleAt(node.samples, frame);
          bind(node.input, 0);
          bind(node.input, 1);
          gl.uniform1i(uniforms.operation, 4);
          gl.uniform4f(uniforms.cropEdges, s.left, s.right, s.top, s.bottom);
        } else if (node.kind === "transform") {
          const s = nativeSampleAt(node.samples, frame);
          bind(node.input, 0);
          bind(node.input, 1);
          gl.uniform1i(uniforms.operation, 2);
          gl.uniform2f(uniforms.center, ...s.center);
          gl.uniform2f(uniforms.pivot, ...s.pivot);
          gl.uniform2f(uniforms.scales, s.scaleX, s.scaleY);
          gl.uniform1f(uniforms.angle, (s.angle * Math.PI) / 180);
          gl.uniform1i(uniforms.edges, s.edges);
          gl.uniform1i(uniforms.nearestTransform, node.nearest ? 1 : 0);
          if (s.shutter) {
            for (const [i, pose] of s.shutter.entries()) {
              const ox = (pose.pivot[0] + pose.center[0] - .5) * width;
              const oy = (1 - pose.pivot[1] + .5 - pose.center[1]) * height;
              const radians = pose.angle * Math.PI / 180;
              const cos = Math.cos(radians), sin = Math.sin(radians);
              if (Math.abs(pose.scaleX) < 1e-8 || Math.abs(pose.scaleY) < 1e-8) {
                shutterX[i * 4 + 3] = 0;
                continue;
              }
              const xx = cos / pose.scaleX, xy = -sin / pose.scaleX;
              const yx = sin / pose.scaleY, yy = cos / pose.scaleY;
              shutterX.set([xx, xy, pose.pivot[0] * width - .5 - xx * ox - xy * oy, 1], i * 4);
              shutterY.set([yx, yy, (1 - pose.pivot[1]) * height - .5 - yx * ox - yy * oy], i * 3);
            }
            gl.uniform1i(uniforms.operation, 6);
            gl.uniform1i(uniforms.shutterCount, s.shutter.length);
            gl.uniform4fv(uniforms["shutterX[0]"], shutterX);
            gl.uniform3fv(uniforms["shutterY[0]"], shutterY);
          }
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      output = program.output;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      bind(output, 0);
      gl.uniform1i(uniforms.operation, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const error = gl.getError();
      if (error !== gl.NO_ERROR)
        throw new Error(`Native effect GPU failed (${error})`);
    },
    readFloatFrame() {
      if (disposed || !output) throw new Error("No native frame has rendered");
      framebuffer(output);
      const pixels = new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return pixels;
    },
    dispose(releaseContext = false) {
      if (disposed) return;
      disposed = true;
      for (const t of textures.values()) gl.deleteTexture(t);
      for (const f of framebuffers.values()) gl.deleteFramebuffer(f);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(maskTexture);
      gl.deleteProgram(pipeline);
      textures.clear();
      framebuffers.clear();
      if (releaseContext) gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
