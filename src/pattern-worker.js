self.onmessage = ({data:{patterns,parts}}) => {
    try {
        const ranges=[];
        for (const source of patterns) {
            const re=new RegExp(source,'gu');
            for (const p of parts) for (const m of p.text.matchAll(re)) {
                if (m[0].length) ranges.push([p.start+m.index,p.start+m.index+m[0].length]);
            }
        }
        self.postMessage({ranges});
    } catch { self.postMessage({error:'黑名单正则无效'}); }
};
