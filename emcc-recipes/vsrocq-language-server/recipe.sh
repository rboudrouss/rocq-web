# vsrocq's language server, with patches/ (see each patch). ocaml-emcc
# builds its OCaml libraries for the target from these sources, into the
# sysroot's findlib directory, before the programs.
SOURCE=url:https://github.com/rocq-prover/vsrocq/archive/refs/tags/v2.6.0.tar.gz
SHA256=694dfa2904c7f633bdcd8b22d21f14acccb0942554ad000eb0917060e81d9db7
PATCH_OCAML=1

MEMPROF_LIMITS=https://gitlab.com/gadmm/memprof-limits/-/archive/v0.3.0/memprof-limits-v0.3.0.tar.gz
MEMPROF_LIMITS_SHA256=398e3706515164759c912f26a1de3e2aac84ef422c4c8b8a3da0177d3feb4779

# The dune project is language-server/, its dune files generated for the
# switch's Rocq. memprof-limits is built as vsrocq-language-server.memprof-limits:
# installing it in the switch would rebuild rocq-runtime, which can use it.
configure_ocaml() {
  find . -mindepth 1 -maxdepth 1 ! -name language-server -exec rm -rf {} +
  (shopt -s dotglob && mv language-server/* .)
  rmdir language-server
  make dune-files
  mkdir -p vendor/memprof-limits
  curl -fsSL --retry 3 -o memprof-limits.tar.gz "$MEMPROF_LIMITS"
  echo "$MEMPROF_LIMITS_SHA256  memprof-limits.tar.gz" | sha256sum -c --quiet
  tar -xzf memprof-limits.tar.gz -C vendor/memprof-limits --strip-components=1
  rm memprof-limits.tar.gz
  cd vendor/memprof-limits
  rm -rf dune-project tests doc
  sed -i -e 's/(public_name memprof-limits)/(public_name vsrocq-language-server.memprof-limits)/' \
    -e 's|%{project_root}/includes|%{project_root}/vendor/memprof-limits/includes|g' src/dune
  cd ../..
  sed -i 's/\bmemprof-limits\b/vsrocq-language-server.memprof-limits/' dm/dune
}
