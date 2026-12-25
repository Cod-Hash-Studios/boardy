/**
 * The shell (decision 0031): a static document of the screens'
 * origin a board lays in a screen's sandboxed frame when the screen's package is on the machine.
 * It asks its parent once, takes from it alone the document and its files as bytes, makes each file
 * a `blob:` address of its own opaque origin (a font a `data:` one, which `font-src` allows), each
 * sheet a `<style>`, and writes the document into itself: the policy it was served with stays the
 * document's. A file it was not given is read from the address of the moment the board sends (`base`).
 * A load of its own origin that fails is an address the page built itself, which resolves against
 * the shell: it says so (`boardy:fallback`), and the board lays that screen from its address.
 * It stops every pinch from the start, and again once it has written the page (`document.open()`
 * drops the window's listeners): until the page's own script runs, held by a script in its head, a
 * pinch left to the frame zoomed the board's page itself.
 */
const SCRIPT = `(function(){function guard(){addEventListener("wheel",function(e){if(e.ctrlKey||e.metaKey)e.preventDefault();},{capture:true,passive:false});addEventListener("gesturestart",function(e){e.preventDefault();});addEventListener("gesturechange",function(e){e.preventDefault();});}guard();var T=/boardy-file:([A-Za-z0-9%._~-]+)/g,I=/@import\\s+(?:url\\(\\s*)?["']?boardy-file:([A-Za-z0-9%._~-]+)["']?\\s*\\)?[^;]*;/g;
function take(e){if(e.source!==parent||!e.data||e.data.type!=="boardy:package")return;removeEventListener("message",take);var d=e.data,dec=new TextDecoder(),urls={},sheets={};
function b64(b){var s="",u=new Uint8Array(b);for(var i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s);}
for(var i=0;i<d.files.length;i++){var f=d.files[i];if(f.type.indexOf("text/css")===0)sheets[f.path]=dec.decode(f.bytes);else if(f.type.indexOf("font/")===0)urls[f.path]="data:"+f.type+";base64,"+b64(f.bytes);else urls[f.path]=URL.createObjectURL(new Blob([f.bytes],{type:f.type}));}
function at(p){return urls[p]||d.base+p.split("/").map(encodeURIComponent).join("/");}
function fill(t,n){return t.replace(I,function(m,k){var p=decodeURIComponent(k);return Object.prototype.hasOwnProperty.call(sheets,p)&&n<3?fill(sheets[p],n+1):m;}).replace(T,function(m,k){return at(decodeURIComponent(k));});}
var html=dec.decode(d.document).replace(/<link\\b[^>]*?\\bhref\\s*=\\s*["']boardy-file:([A-Za-z0-9%._~-]+)["'][^>]*>/gi,function(m,k){var p=decodeURIComponent(k);return Object.prototype.hasOwnProperty.call(sheets,p)&&/\\brel\\s*=\\s*["']?stylesheet/i.test(m)?"<style>"+fill(sheets[p],1).replace(/<\\/style/gi,"<\\\\/style")+"</style>":m;});
document.open();document.write(fill(html,0));document.close();guard();
var own=location.origin+"/shell/";addEventListener("error",function(ev){var t=ev.target,s=t&&(t.currentSrc||t.src||t.href);if(typeof s==="string"&&s.indexOf(own)===0)parent.postMessage({type:"boardy:fallback"},"*");},true);}
addEventListener("message",take);parent.postMessage({type:"boardy:shell"},"*");})();`;

export const SHELL_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>${SCRIPT}</script></body></html>`;

/** Its fingerprint, in its address: a release that changes it is laid from another address. */
export const SHELL_TAG = new Bun.CryptoHasher("sha256")
  .update(SHELL_HTML)
  .digest("hex")
  .slice(0, 12);

export const SHELL_PATH = `/shell/${SHELL_TAG}.html`;
