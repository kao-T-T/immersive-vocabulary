// Host i18n can translate labels using their original Chinese string as key.
export const tr = s => window.SillyTavern?.getContext?.().translate?.(s) ?? s;
export function el(tag,text,cls) {
    const e=document.createElement(tag);
    if (text!=null) e.textContent=text;
    if (cls) e.className=cls;
    return e;
}
export function button(text,fn) {
    const b=el('button',tr(text),'menu_button iv-btn'); b.type='button';
    b.addEventListener('click',async ev=>{
        ev.preventDefault();ev.stopPropagation();
        if(b.disabled) return;
        b.disabled=true;
        try {await fn(ev);} catch(err) {notice(err.message);}
        finally {b.disabled=false;}
    });
    return b;
}
export function notice(text) {
    if(window.toastr) window.toastr.info(text,'沉浸式英语学习');
    else console.info('[Immersive Vocabulary]',text);
}
export function icon(name) {
    const i=el('i',null,'fa-solid fa-'+name);i.setAttribute('aria-hidden','true');return i;
}
export function line(parent,label,control) {
    const l=el('label',null,'iv-line');l.append(el('span',tr(label)),control);parent.append(l);return control;
}
export function select(options,value) {
    const s=el('select',null,'text_pole');
    for (const [v,name] of Object.entries(options)) {const o=el('option',tr(name));o.value=v;s.append(o);}
    s.value=value;return s;
}
export function input(type,value) {
    const x=el('input',null,'text_pole');x.type=type;x.value=value??'';return x;
}
export function download(name,content,type='text/plain;charset=utf-8') {
    const a=el('a');const url=URL.createObjectURL(new Blob(Array.isArray(content)?content:[content],{type}));
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
export function dialog(title) {
    const d=el('dialog',null,'iv-dialog'),header=el('header'),body=el('div',null,'iv-dialog-body');
    header.append(el('strong',tr(title)),button('关闭',()=>d.close()));d.append(header,body);
    d.addEventListener('close',()=>d.remove(),{once:true});
    d.addEventListener('click',e=>{if(e.target===d)d.close();});
    document.body.append(d);d.showModal();return {d,body};
}
export function picker(accept,callback) {
    const f=input('file','');f.accept=accept;
    f.onchange=async()=>{if(f.files[0])try {await callback(f.files[0]);} catch(err){notice(err.message);}};
    f.click();
}
