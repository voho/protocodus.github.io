// Preserve the native nave's four-lane summation order. Clang lowers those
// lanes to scalar instructions for the JavaScript build. Only the pipes
// switch to their independently compiled single-pipe kernels below.
#include "Nave.h"
#undef OREGANA_FOUR
