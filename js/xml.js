/* A small XML reader for OpenRocket documents. No namespaces, no DTD. */
var Ogive = Ogive || {};

Ogive.parseXml = function (text) {
  var i = 0;
  var n = text.length;

  function skip() {
    while (i < n) {
      var c = text.charCodeAt(i);
      if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
      i++;
    }
  }

  function decode(s) {
    return s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); })
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&amp;/g, "&");
  }

  function parseAttrs() {
    var attrs = {};
    while (i < n) {
      skip();
      var c = text[i];
      if (c === ">" || c === "/" || c === "?") break;
      var start = i;
      while (i < n && /[A-Za-z0-9_:\-]/.test(text[i])) i++;
      var key = text.slice(start, i);
      skip();
      if (text[i] !== "=") break;
      i++;
      skip();
      var q = text[i];
      if (q !== '"' && q !== "'") break;
      i++;
      var v0 = i;
      while (i < n && text[i] !== q) i++;
      attrs[key] = decode(text.slice(v0, i));
      i++;
    }
    return attrs;
  }

  function parseNode() {
    skip();
    if (text[i] !== "<") return null;
    if (text.startsWith("<!--", i)) {
      var end = text.indexOf("-->", i + 4);
      i = end < 0 ? n : end + 3;
      return parseNode();
    }
    if (text.startsWith("<?", i)) {
      var end2 = text.indexOf("?>", i + 2);
      i = end2 < 0 ? n : end2 + 2;
      return parseNode();
    }
    if (text.startsWith("<!", i)) {
      var end3 = text.indexOf(">", i + 2);
      i = end3 < 0 ? n : end3 + 1;
      return parseNode();
    }
    i++;
    var t0 = i;
    while (i < n && /[A-Za-z0-9_:\-]/.test(text[i])) i++;
    var tag = text.slice(t0, i);
    var attrs = parseAttrs();
    skip();
    if (text[i] === "/" && text[i + 1] === ">") {
      i += 2;
      return { tag: tag, attrs: attrs, children: [], text: "" };
    }
    if (text[i] !== ">") throw new Error("Malformed XML near " + text.slice(i, i + 40));
    i++;
    var children = [];
    var texts = [];
    while (i < n) {
      if (text.startsWith("</", i)) {
        i += 2;
        while (i < n && text[i] !== ">") i++;
        i++;
        break;
      }
      if (text[i] === "<") {
        var child = parseNode();
        if (child) children.push(child);
      } else {
        var t1 = i;
        while (i < n && text[i] !== "<") i++;
        texts.push(text.slice(t1, i));
      }
    }
    return { tag: tag, attrs: attrs, children: children, text: decode(texts.join("")).trim() };
  }

  skip();
  var root = parseNode();
  if (!root) throw new Error("Empty XML");
  return root;
};

Ogive.child = function (node, tag) {
  if (!node) return null;
  var list = node.children;
  for (var i = 0; i < list.length; i++) if (list[i].tag === tag) return list[i];
  return null;
};

Ogive.children = function (node, tag) {
  var out = [];
  if (!node) return out;
  var list = node.children;
  for (var i = 0; i < list.length; i++) if (!tag || list[i].tag === tag) out.push(list[i]);
  return out;
};

Ogive.text = function (node, tag) {
  var c = Ogive.child(node, tag);
  return c ? c.text : "";
};

Ogive.num = function (node, tag, fallback) {
  var t = Ogive.text(node, tag);
  if (t === "" || t == null) return fallback;
  var v = parseFloat(t);
  return isNaN(v) ? fallback : v;
};
