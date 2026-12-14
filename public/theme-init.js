try {
  var t = localStorage.getItem("overbill:theme");
  if (t !== "dark") t = "light";
  document.documentElement.dataset.theme = t;
  var syncThemeColor = function () {
    var color = document.documentElement.dataset.theme === "dark" ? "#14121f" : "#f8f6ff";
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
      if (meta.getAttribute("content") !== color) meta.setAttribute("content", color);
    });
  };
  syncThemeColor();
  new MutationObserver(syncThemeColor).observe(document.head, { childList: true });
} catch (e) {}
try{var d=document.documentElement.dataset;var n=localStorage.getItem("overbill:density");d.density=n==="compact"||n==="spacious"?n:"comfortable";if(localStorage.getItem("overbill:redact")==="1")d.redact="1"}catch(e){}
try{var w=JSON.parse(localStorage.getItem("overbill:workspace")||"{}");if(w&&(w.accent==="blush"||w.accent==="mint"||w.accent==="butter"))document.documentElement.dataset.accent=w.accent}catch(e){}
