#ifndef FOLLOWING_DIAGNOSTICS_H
#define FOLLOWING_DIAGNOSTICS_H

/* Diagnostic expressions must have no gameplay side effects. */
#ifdef FW_DIAGNOSTICS
#define FW_DIAG(...) do { __VA_ARGS__; } while (0)
#else
#define FW_DIAG(...) ((void)0)
#endif

#endif
