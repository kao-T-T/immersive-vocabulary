import {parseFile,preview} from './import.js';
let rows=[],result;
self.onmessage=async ({data})=>{
    try {
        if (data.file) rows=parseFile(await data.file.text(),data.file.name);
        if(data.accept) {
            if(!result || result.errors.length || !result.entries.length)throw new Error('请先修正导入预览中的错误');
            self.postMessage({entries:result.entries});return;
        }
        result=preview(rows,data.mapping || {});
        self.postMessage({keys:[...new Set(rows.slice(0,150).flatMap(Object.keys))],total:rows.length,count:result.entries.length,
            errors:result.errors.slice(0,12),errorCount:result.errors.length,sample:result.entries.slice(0,6)});
    } catch(err){self.postMessage({error:err.message});}
};
