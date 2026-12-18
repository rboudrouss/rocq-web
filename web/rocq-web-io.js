// Linked (--pre-js) in the LSP worker (worker/lsp_worker.ml). vsrocq reads
// LSP from stdin and writes it to stdout, with Content-Length headers. In a
// Web Worker, these are the page's messages (JSON strings) and the worker's
// postMessage; under node, the process's stdin and stdout. The program runs
// in a thread of its own, so this thread stays free to receive them.
(function () {
  if (ENVIRONMENT_IS_PTHREAD) return;
  var POLLIN = 0x001, POLLOUT = 0x004, POLLRDNORM = 0x040, EAGAIN = 6, ESPIPE = 70;
  var input = [];
  var ended = false;
  var inputNode = null;
  var utf8 = new TextEncoder();
  function receive(bytes) {
    input.push(bytes);
    if (inputNode) inputNode.notifyListeners(POLLIN | POLLRDNORM);
  }
  function receiveMessage(s) {
    var body = utf8.encode(s);
    receive(utf8.encode("Content-Length: " + body.length + "\r\n\r\n"));
    receive(body);
  }
  var send;

  var isNode = typeof process == "object" && process.versions && process.versions.node;
  if (isNode) {
    var fs = require("fs");
    process.stdin.on("data", function (b) {
      receive(new Uint8Array(b.buffer, b.byteOffset, b.length));
    });
    process.stdin.on("end", function () {
      ended = true;
      if (inputNode) inputNode.notifyListeners(POLLIN | POLLRDNORM);
    });
    send = function (bytes) {
      fs.writeSync(1, bytes);
    };
  } else {
    var decoder = new TextDecoder();
    var pending = new Uint8Array(0);
    var headerEnd = function () {
      for (var i = 0; i + 3 < pending.length; i++)
        if (pending[i] === 13 && pending[i + 1] === 10 && pending[i + 2] === 13 && pending[i + 3] === 10) return i;
      return -1;
    };
    send = function (bytes) {
      var all = new Uint8Array(pending.length + bytes.length);
      all.set(pending);
      all.set(bytes, pending.length);
      pending = all;
      for (;;) {
        var end = headerEnd();
        if (end < 0) return;
        var m = /Content-Length: *(\d+)/i.exec(decoder.decode(pending.subarray(0, end)));
        var len = m ? Number(m[1]) : 0;
        if (pending.length < end + 4 + len) return;
        self.postMessage(decoder.decode(pending.subarray(end + 4, end + 4 + len)));
        pending = pending.slice(end + 4 + len);
      }
    };
    self.onmessage = function (e) {
      if (e.data && e.data.rocqWebFs) globalThis.rocqWebFs(e.data.rocqWebFs);
      else receiveMessage(typeof e.data == "string" ? e.data : JSON.stringify(e.data));
    };
  }

  var stdin = {
    read: function (stream, buffer, offset, length) {
      var n = 0;
      while (n < length && input.length) {
        var chunk = input[0];
        var k = Math.min(chunk.length, length - n);
        buffer.set(chunk.subarray(0, k), offset + n);
        n += k;
        if (k === chunk.length) input.shift();
        else input[0] = chunk.subarray(k);
      }
      if (n === 0 && !ended) throw new FS.ErrnoError(EAGAIN);
      return n;
    },
    poll: function () {
      return input.length || ended ? POLLIN | POLLRDNORM : 0;
    },
    llseek: function () {
      throw new FS.ErrnoError(ESPIPE);
    },
  };
  var stdout = {
    write: function (stream, buffer, offset, length) {
      send(buffer.slice(offset, offset + length));
      return length;
    },
    poll: function () {
      return POLLOUT;
    },
    llseek: stdin.llseek,
  };
  function replace(fd, name, flags, ops) {
    var node = new FS.FSNode(null, name, 0o20666, 0);
    FS.closeStream(fd);
    FS.createStream({ node: node, path: "/dev/" + name, flags: flags, seekable: false, position: 0, stream_ops: ops }, fd);
    return node;
  }
  var initialized = Module["onRuntimeInitialized"];
  Module["onRuntimeInitialized"] = function () {
    inputNode = replace(0, "rocq-lsp-in", 0, stdin);
    replace(1, "rocq-lsp-out", 1, stdout);
    if (initialized) initialized();
  };
})();
