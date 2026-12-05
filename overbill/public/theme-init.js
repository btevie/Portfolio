try{var t=localStorage.getItem("overbill:theme");if(t!=="dark")t="light";document.documentElement.dataset.theme=t}catch(e){}
try{var d=document.documentElement.dataset;var n=localStorage.getItem("overbill:density");d.density=n==="compact"||n==="spacious"?n:"comfortable";if(localStorage.getItem("overbill:redact")==="1")d.redact="1"}catch(e){}
