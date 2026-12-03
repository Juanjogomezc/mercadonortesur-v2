(function(){
  const allowed=sessionStorage.getItem("mnsDevelopmentAccess")==="granted";
  if(!allowed){location.replace(document.currentScript.dataset.entry||"index.html");}
})();