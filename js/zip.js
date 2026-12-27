/* ZIP reader for .ork files. Methods 0 (store) and 8 (deflate). */
var Ogive = Ogive || {};

Ogive.unzip = function (buffer) {
  var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  function u16(o) { return view.getUint16(o, true); }
  function u32(o) { return view.getUint32(o, true); }

  var eocd = -1;
  var start = Math.max(0, bytes.length - 22 - 65536);
  for (var i = bytes.length - 22; i >= start; i--) {
    if (u32(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This file is not a zip archive. .ork files are zipped XML.");

  var count = u16(eocd + 10);
  var central = u32(eocd + 16);
  var files = [];
  var p = central;
  for (var n = 0; n < count; n++) {
    if (u32(p) !== 0x02014b50) throw new Error("Broken zip central directory");
    var method = u16(p + 10);
    var compSize = u32(p + 20);
    var nameLen = u16(p + 28);
    var extraLen = u16(p + 30);
    var commentLen = u16(p + 32);
    var localOff = u32(p + 42);
    var name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    var localNameLen = u16(localOff + 26);
    var localExtraLen = u16(localOff + 28);
    var dataOff = localOff + 30 + localNameLen + localExtraLen;
    var comp = bytes.subarray(dataOff, dataOff + compSize);
    files.push({ name: name, method: method, data: comp });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
};

Ogive.inflateRaw = function (bytes) {
  if (typeof DecompressionStream === "undefined") {
    return Promise.reject(new Error("This browser cannot inflate zip entries."));
  }
  var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).arrayBuffer().then(function (buf) {
    return new Uint8Array(buf);
  });
};

Ogive.decodeZipText = function (file) {
  if (file.method === 0) return Promise.resolve(new TextDecoder().decode(file.data));
  if (file.method === 8) {
    return Ogive.inflateRaw(file.data).then(function (raw) {
      return new TextDecoder().decode(raw);
    });
  }
  return Promise.reject(new Error("Unsupported zip method " + file.method + " in " + file.name));
};

Ogive.decodeZipBytes = function (file) {
  if (file.method === 0) return Promise.resolve(file.data);
  if (file.method === 8) return Ogive.inflateRaw(file.data);
  return Promise.reject(new Error("Unsupported zip method " + file.method));
};
