// Signal a completed top-level sign-in without reading credentials or tokens.
(() => {
  if(window!==window.top)return;
  let notified=false,timer;
  const visible=node=>node?.isConnected&&node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
  function check(){
    const ready=[...document.querySelectorAll('textarea,[contenteditable="true"]')].some(node=>visible(node)&&!node.disabled)&&
      ![...document.querySelectorAll('input[type="password"]')].some(visible);
    if(!ready){notified=false;return;}
    if(notified)return;notified=true;
    void chrome.runtime.sendMessage({type:'ai-apply.deepseek-session-ready'}).catch(()=>{notified=false;});
  }
  const observer=new MutationObserver(()=>{clearTimeout(timer);timer=setTimeout(check,100);});
  observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden','style','class']});
  check();window.addEventListener('pagehide',()=>{clearTimeout(timer);observer.disconnect();},{once:true});
})();
