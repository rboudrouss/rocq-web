/* The flag the page sets in shared memory to interrupt Rocq
   (globalThis.rocqWeb.interrupted(), web/rocq-web-io.js) */
#include <caml/mlvalues.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

EM_JS(int, rocq_web_interrupted_js, (void), {
  var w = globalThis.rocqWeb;
  return w && w.interrupted ? w.interrupted() : 0;
});
#endif

value rocq_web_interrupted(value unit)
{
  (void)unit;
#ifdef __EMSCRIPTEN__
  return Val_bool(rocq_web_interrupted_js());
#else
  return Val_false;
#endif
}
