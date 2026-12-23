// Round: as Wool, with rounder stitches: the V bends, and each leg has a soft rim.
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

const mat2 m = mat2( 0.80,  0.60, -0.60,  0.80 );
const float PI = 3.1415926535;

float hash( float n )
{
    return fract(sin(n)*43758.5453);
}

float noise( in vec2 x )
{
    vec2 p = floor(x);
    vec2 f = fract(x);

    f = f*f*(3.0-2.0*f);

    float n = p.x + p.y*57.0;

    return mix(mix( hash(n+  0.0), hash(n+  1.0),f.x),
               mix( hash(n+ 57.0), hash(n+ 58.0),f.x),f.y);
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
// smoothed so it bends at its tip and its sides instead of folding (ROUND_V: 0 is the sharp V)
const float ROUND_V = 0.12;
float softTriangle(float x) {
  return 0.25 - asin((1.0 - ROUND_V) * cos(2.0 * PI * x)) / (4.0 * asin(1.0 - ROUND_V));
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

  st *= u_tex0Resolution;      // Scale up the space by 3

  vec2 _st = fract(st); // Wrap around 1.0
  st.y += 0.5*softTriangle(_st.x) - 0.125;

  _st = fract(st); // Wrap around 1.0

  vec2 middle = ( floor(st) + vec2(0.5)) / u_tex0Resolution;
  vec4 pixel = texture2D(u_tex0, middle);

  float _x = 0.4 +  sqrt(abs(cos(_st.x*PI)*sin(_st.x*PI)));
  float _y = 0.4 +  sqrt(abs(sin(_st.y*PI)));
  color = vec3(0.1) + vec3( _x*_y);
  // the legs' ends rounded: in stitch widths (a stitch is cell.y / cell.x widths tall), each leg
  // half a stitch wide, its corners darkened as the gaps between legs are
  vec2 cell = u_size / u_tex0Resolution;
  float tall = cell.y / cell.x;
  vec2 leg = vec2((fract(_st.x * 2.0) - 0.5) * 0.5, (_st.y - 0.5) * tall);
  // a soft rim inside each leg, following its rounded outline: its corners fall off sooner than
  // its sides, as a loop of yarn's would
  float edge = roundedBox(leg, vec2(0.25, 0.5 * tall), 0.2);
  color *= mix(0.55, 1.0, smoothstep(0.02, -0.12, edge));

  // add whool fibers effect. In the stitch's own coordinates (_st), from a seed of the stitch and
  // its color: each stitch differs, and its fibers change only when its color does (noise across
  // the whole pattern would stay put while an animation's colors slide under it, like stains on
  // glass)
  float seed = hash(dot(floor(st), vec2(1.0, 157.0)) + dot(pixel.rgb, vec3(31.0, 73.0, 117.0)));
  vec2 offset = vec2(seed, fract(seed * 13.7)) * 50.0;
  float a = step(0.5,_st.x)* PI * 0.5;
  vec2 fiberDir = rotate(vec2(0.5, 10.0),a);
  float fiber = 0.8 + 0.6 * fbm( fiberDir*_st + offset );
  color *= vec3(fiber);
  // the grain, also per stitch, and each stitch a little lighter or darker; 0.47 keeps the old
  // shader's average brightness (0.52 with the legs' rims)
  color *= 0.52 * (0.8 + 0.4 * fbm( _st * 3.0 + offset.yx ));
  color *= 0.82 + 0.36 * fract(seed * 7.3);

  gl_FragColor = pixel*vec4(color,1.0);

}
