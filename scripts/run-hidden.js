// Starts a program with a hidden window. Windows runs this at sign-in for
// `npm run background`: wscript.exe //B run-hidden.js <program> <args...>
// (JScript, because Node always opens a console window and VBScript is being
// phased out of Windows.)
var args = WScript.Arguments;
var parts = [];
for (var i = 0; i < args.length; i++) {
  var a = args(i);
  parts.push(/[\s"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a);
}
new ActiveXObject('WScript.Shell').Run(parts.join(' '), 0, false);
