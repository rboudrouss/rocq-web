(* vsrocqtop's main, with Rocq's plugins as wasm side modules, and Rocq
   checking in the main thread: only its deep recursions go on new stacks *)

let log = Dm.Log.mk_log "top"

let loop () =
  let rec loop todo =
    flush_all ();
    let ready, todo = Sel.pop todo in
    loop (Sel.Todo.add todo (LspManager.handle_event ready))
  in
  try loop (Sel.Todo.add Sel.Todo.empty (LspManager.init ()))
  with exn ->
    let info = Exninfo.capture exn in
    log.error (fun () ->
        "server stopped on an uncaught exception: "
        ^ Pp.string_of_ppcmds (CErrors.iprint_no_report info));
    exit 1

(* Rocq's own Timeout (setitimer and SIGALRM) never fires in WebAssembly *)
let deadlines = ref []
let deadlines_lock = Mutex.create ()

let rec watch () =
  Thread.delay 0.05;
  let now = Unix.gettimeofday () in
  Mutex.protect deadlines_lock (fun () ->
      deadlines :=
        List.filter
          (fun (deadline, token) ->
            if now < deadline then true
            else (
              Memprof_limits.Token.set token;
              false))
          !deadlines);
  watch ()

let timeout n f x =
  let token = Memprof_limits.Token.create () in
  let entry = (Unix.gettimeofday () +. n, token) in
  Mutex.protect deadlines_lock (fun () -> deadlines := entry :: !deadlines);
  let remove () = Mutex.protect deadlines_lock (fun () -> deadlines := List.filter (( != ) entry) !deadlines) in
  match Memprof_limits.limit_with_token ~token (fun () -> f x) with
  | Ok v ->
    remove ();
    Ok v
  | Error _ ->
    let _, info = Exninfo.capture Control.Timeout in
    Error info
  | exception e ->
    let e = Exninfo.capture e in
    remove ();
    Exninfo.iraise e

let () =
  let plugins = Stdlib.Option.value (Sys.getenv_opt "ROCQ_WEB_PLUGINS") ~default:"/plugins" in
  Rocq_web_plugins.Plugins.install ~dir:plugins;
  ignore (Thread.create watch ());
  Control.set_timeout { Control.timeout };
  Coqinit.init_ocaml ();
  let opts = Args.get_local_args (Args.Server_start (Sys.getcwd ())) in
  Coqinit.init_runtime ~usage:(Args.usage ()) opts;
  Safe_typing.allow_delayed_constants := true;
  Loadpath.load_vos_libraries := true;
  ignore (Thread.create loop ());
  Dm.ProverThread.run_jobs ()
