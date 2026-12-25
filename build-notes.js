// Render the public work log during the site build. Only headings, paragraphs and HTTPS links.
const fs = require("node:fs");
const safe = t=>t.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const notes = fs.readFileSync("WORKLOG.md","utf8").trim().split(/\n\n+/).map(block=>{
  let tag=block.startsWith("## ")?"h2":block.startsWith("# ")?"h1":"p";
  const body=safe(block.replace(/^##? /,"")).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,'<a href="$2">$1</a>');
  return "<"+tag+">"+body+"</"+tag+">";
}).join("\n");
fs.mkdirSync("public/notes",{recursive:true});
fs.writeFileSync("public/notes/index.html",`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Public field notes · LatchScribe</title><link rel="icon" href="/mark.svg"><link rel="canonical" href="https://latchscribe.com/notes/">
<meta name="description" content="The LatchScribe experiment log, including the methods, failures, limitations and next tests.">
<link rel="stylesheet" href="/benchmark/report.css">
<style>article{max-width:780px;margin:auto;padding:55px 0 80px}article h1{font-size:clamp(45px,6vw,72px)}article h2{font:600 clamp(21px,3vw,27px)/1.3 system-ui;letter-spacing:-.03em;border-top:1px solid #ccd9d4;padding-top:27px;margin-top:39px}article p{font-size:17px;line-height:1.72}article a{color:#075c4c}</style></head>
<body><header><div class="wrap nav"><a class="brand" href="/"><img src="/mark.svg" width="35" height="35" alt="">LatchScribe</a><a href="/booking/">Demo</a><a class="button" href="/benchmark/">Benchmark ↗</a></div></header>
<main class="wrap"><article><div class="label">Open work log &nbsp; / &nbsp; Evidence and limits</div>${notes}
<p><a href="https://github.com/lestercrafton/latchscribe/commits/main/WORKLOG.md">Revision history ↗</a> &nbsp; <a href="/llms.txt">Agent guide ↗</a></p></article></main></body></html>`);
