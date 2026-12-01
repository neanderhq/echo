import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkEmailFormat(browser, kind, message, {copy, links, requireHtml=true}) {
  const text=message.Text.replaceAll('\r\n','\n').trim();
  for(const part of copy) assert(text.includes(part),kind+' text is missing '+part);
  assert.deepEqual(text.match(/https?:\/\/[^\s]+/g),links.map(({href})=>href),kind+' text links');
  const evidenceDir=process.env.ECHO_EMAIL_RENDER_DIR;
  const widthChecks=[];
  const layoutWidths=[];
  if(message.HTML){
    const page=await browser.newPage();
    try {
      await page.route('**/*',route=>route.abort());
      for(const width of [640,375]){
        await page.setViewportSize({width,height:480});
        await page.setContent(message.HTML);
        assert.equal(await page.locator('h1').count(),1,kind+' heading');
        assert.equal(await page.locator('img, script, iframe, link[rel="stylesheet"]').count(),0,kind+' external dependencies');
        const visible=await page.locator('body').innerText();
        for(const part of copy) assert(visible.includes(part),kind+' HTML is missing '+part);
        const layout=await page.evaluate(()=>({
          viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth,
        }));
        assert(layout.document<=width&&layout.body<=width,
          kind+' overflows at '+width+'px: document '+layout.document+'px, body '+layout.body+'px');
        layoutWidths.push(layout);
        const actions=page.getByRole('link');
        assert.equal(await actions.count(),links.length,kind+' action count');
        for(const [index,{label,href}] of links.entries()){
          const action=actions.nth(index);
          assert.equal(await action.innerText(),label);
          assert.equal(await action.getAttribute('href'),href);
          await page.keyboard.press('Tab');
          assert(await action.evaluate(el=>{
            const style=getComputedStyle(el);
            return el===document.activeElement&&el.matches(':focus-visible')&&
              style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>0;
          }),kind+' keyboard focus on '+label);
          const box=await action.boundingBox();
          assert(box&&box.x>=0&&box.x+box.width<=width&&box.width>=24,kind+' action width');
          if(index===0) assert(box.height>=40,kind+' primary action touch target');
          else {
            const primary=await actions.first().boundingBox();
            // The legacy footer is a text link with room for a 24px target.
            assert(box.height>=24||box.y-primary.y-primary.height>=24,kind+' footer target spacing');
          }
        }
        widthChecks.push(width);
        await page.locator(':focus').blur();
        if(evidenceDir){
          await mkdir(evidenceDir,{recursive:true});
          await page.screenshot({path:join(evidenceDir,kind+'-'+width+'.png'),animations:'disabled'});
        }
      }
    } finally { await page.close(); }
  } else assert(!requireHtml,kind+' HTML alternative is missing');
  if(evidenceDir){
    await mkdir(evidenceDir,{recursive:true});
    await writeFile(join(evidenceDir,kind+'.json'),JSON.stringify({
      subject:message.Subject,messageId:message.MessageID,text,html:message.HTML||null,widthChecks,layoutWidths,
    },null,2)+'\n');
    if(message.HTML) await writeFile(join(evidenceDir,kind+'.html'),message.HTML);
  }
}
