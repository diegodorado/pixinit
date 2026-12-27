// The knitted look: one stitch, its parts set by uniforms (knit-render.ts has the presets that
// bring back the earlier shaders' looks: Classic, the first one; Wool; Round).
#ifdef GL_ES
// zoomed in, pixel positions run into the thousands: mediump isn't enough where highp exists
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#endif

uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_time;

uniform sampler2D u_tex0;
uniform vec2 u_tex0Resolution;
// where the pattern is on the canvas, in pixels: its bottom-left corner and its size
uniform vec2 u_origin;
uniform vec2 u_size;

// how the stitches look (knit-render.ts has the presets: Classic, Wool, Round)
// the V's bend: 0 folds sharply, higher bends rounder
uniform float u_round;
// the soft rim along each leg's rounded outline: 0 none, 1 full
uniform float u_edges;
// the fibers: 0 run across the whole fabric, 1 each stitch its own
uniform float u_fibers;
// the grain: 0 coarse, across the fabric; 1 fine, in each stitch
uniform float u_grain;
// large light and dark patches across the fabric: 0 none, 1 full
uniform float u_blotches;
// each stitch a little lighter or darker than its neighbors: 0 none, 1 full
uniform float u_variation;
// the grid: 0 perfect, 1 bent (rows sag, columns lean)
uniform float u_wobble;
uniform float u_brightness;
// light caught by the wool's own fibers, whatever its dye: seen on dark yarns. How much of it black
// yarns keep (colored ones, navy or dark red, have it all)
uniform float u_sheen;

const mat2 m = mat2( 0.80,  0.60, -0.60,  0.80 );
const float PI = 3.1415926535;

// a random number for a place (whole x and y) and a kind (z). Without sin(): GPUs round it, each its
// own way, and what should be random came back again and again, in diagonal lines over the fabric
// (after Dave Hoskins' "Hash without Sine", MIT)
float hash( vec3 p )
{
    p = fract(p*0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y)*p.z);
}

float noise( in vec2 x )
{
    vec2 p = floor(x);
    vec2 f = fract(x);

    f = f*f*(3.0-2.0*f);

    return mix(mix( hash(vec3(p, 0.0)), hash(vec3(p + vec2(1.0, 0.0), 0.0)),f.x),
               mix( hash(vec3(p + vec2(0.0, 1.0), 0.0)), hash(vec3(p + vec2(1.0, 1.0), 0.0)),f.x),f.y);
}

float fbm( vec2 p )
{
    float f = 0.0;

    f += 0.50000*noise( p ); p = m*p*2.02;
    f += 0.25000*noise( p ); p = m*p*2.03;
    f += 0.12500*noise( p ); p = m*p*2.01;
    f += 0.06250*noise( p ); p = m*p*2.04;
    f += 0.03125*noise( p );

    return f/0.984375;
}

// the V: each column shifted by a triangle wave (0 at the stitch's sides, 0.5 in its middle),
// smoothed by u_round so it bends at its tip and sides instead of folding (0: the sharp V, exactly)
float softTriangle(float x) {
  // the sharp V as it was, exactly (the curve's float error would move stitch borders a hair)
  if (u_round <= 0.0) return min(x, 1.0 - x);
  float k = 1.0 - u_round;
  return 0.25 - asin(k * cos(2.0 * PI * x)) / (4.0 * asin(k));
}

// each leg's corners: a rounded box in stitch widths (b its half size, r its corners' radius);
// negative inside
float roundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 rotate(vec2 v, float a) {
	float s = sin(a);
	float c = cos(a);
	mat2 m = mat2(c, -s, s, c);
	return m * v;
}

void main() {

  vec2 st = (gl_FragCoord.xy - u_origin)/u_size;
  // around the pattern: nothing (the workspace shows through)
  if (st.x < 0. || st.y < 0. || st.x > 1. || st.y > 1.) {
    gl_FragColor = vec4(0.);
    return;
  }
  vec3 color = vec3(0.0);

  st *= u_tex0Resolution;      // in stitches

  // the grid bent by slow noise: a quarter of a stitch each way at most, so each stitch keeps
  // its color and the pattern reads the same
  if (u_wobble > 0.0) {
    vec2 bend = vec2(noise(st * 0.23), noise(st * 0.23 + vec2(7.1, 3.7))) - 0.5;
    st += u_wobble * 0.5 * bend;
  }

  vec2 _st = fract(st); // Wrap around 1.0
  st.y += 0.5*softTriangle(_st.x) - 0.125;

  _st = fract(st); // Wrap around 1.0

  vec2 middle = ( floor(st) + vec2(0.5)) / u_tex0Resolution;
  vec4 pixel = texture2D(u_tex0, middle);

  float _x = 0.4 +  sqrt(abs(cos(_st.x*PI)*sin(_st.x*PI)));
  float _y = 0.4 +  sqrt(abs(sin(_st.y*PI)));
  color = vec3(0.1) + vec3( _x*_y);

  // the legs' ends rounded: in stitch widths (a stitch is cell.y / cell.x widths tall), each leg
  // half a stitch wide, a soft rim inside it following its rounded outline: its corners fall off
  // sooner than its sides, as a loop of yarn's would
  if (u_edges > 0.0) {
    vec2 cell = u_size / u_tex0Resolution;
    float tall = cell.y / cell.x;
    vec2 leg = vec2((fract(_st.x * 2.0) - 0.5) * 0.5, (_st.y - 0.5) * tall);
    float edge = roundedBox(leg, vec2(0.25, 0.5 * tall), 0.2);
    color *= mix(1.0, mix(0.55, 1.0, smoothstep(0.02, -0.12, edge)), u_edges);
  }

  // the stitch's own light and shadow, before the wool's texture: 1 at its brightest
  float lit = color.r / 1.65;

  // wool fibers, along each leg. Per stitch (u_fibers 1): in the stitch's own coordinates, from
  // a seed of the stitch and its color, so they change only when its color does. Across the
  // fabric (0): one noise for the whole pattern, as the first shader had
  float seed = hash(vec3(floor(st), dot(pixel.rgb, vec3(31.0, 73.0, 117.0))));
  vec2 offset = vec2(seed, fract(seed * 13.7)) * 50.0;
  float a = step(0.5,_st.x)* PI * 0.5;
  vec2 fiberDir = rotate(vec2(0.5, 10.0),a);
  float fabricFiber = u_fibers < 1.0 ? 0.8 + 0.6 * fbm( fiberDir*st ) : 0.0;
  float stitchFiber = u_fibers > 0.0 ? 0.8 + 0.6 * fbm( fiberDir*_st + offset ) : 0.0;
  // the texture gathered on its own, around 1
  float wool = mix(fabricFiber, stitchFiber, u_fibers) / 1.1;

  // the grain: coarse across the fabric, or fine in each stitch (0.47 keeps the fine one's
  // average brightness at the coarse one's)
  float coarseGrain = u_grain < 1.0 ? 0.25 + 0.7 * fbm( st ) : 0.0;
  float fineGrain = u_grain > 0.0 ? 0.47 * (0.8 + 0.4 * fbm( _st * 3.0 + offset.yx )) : 0.0;
  float grainLevel = mix(0.6, 0.47, u_grain);
  wool *= mix(coarseGrain, fineGrain, u_grain) / grainLevel;
  float patchLevel = mix(1.0, 0.6, u_blotches);
  wool *= mix(1.0, 0.25 + 0.7 * fbm( st * 0.24 ), u_blotches) / patchLevel;
  wool *= mix(1.0, 0.82 + 0.36 * fract(seed * 7.3), u_variation);
  color *= 1.1 * grainLevel * patchLevel * wool * u_brightness;

  // the sheen: the texture times a dark color is next to nothing, so on dark yarns it's added as
  // light too. The same texture, never turned over: what's lighter on a light yarn is lighter on a
  // dark one, so a patch or a fiber goes on from one to the other. In the yarn's tint, mostly; the
  // gaps between the stitches stay dark
  // (tint: the yarn's color at full brightness, white for black)
  float brightest = max(pixel.r, max(pixel.g, pixel.b));
  vec3 tint = (pixel.rgb + 0.02) / (brightest + 0.02);
  float dark = 1.0 - dot(pixel.rgb, vec3(0.299, 0.587, 0.114));
  // (squared: no cutoff, which would leave holes with an edge)
  float caught = min(0.42 * wool * wool, 1.2) * lit * sqrt(lit);
  // how much of a color the yarn is: a nearly black one is hardly any, and its slight cast (a black
  // picked from a photo) isn't to show in its fibers
  float colored = smoothstep(0.05, 0.2, brightest);
  vec3 sheen = mix(vec3(1.0), tint, 0.65 * colored) * caught * dark * dark * dark * 0.26 * u_brightness;
  // less on black and nearly black yarns, so they still look black (navy keeps it all)
  sheen *= mix(u_sheen, 1.0, colored);

  gl_FragColor = vec4(pixel.rgb * color + sheen, pixel.a);

}
