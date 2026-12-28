
import * as vscode from 'vscode';
import { dialogPreview, dialogList } from './core';
import { isBlockedPath, resolveInsideWorkspace, toRelative } from './core';

async function docAt(root:string,path:string,line:number,column:number){
  if(isBlockedPath(path)) throw new Error(`Blocked: ${path}`);
  const abs=resolveInsideWorkspace(root,path);
  if(!abs) throw new Error(`Path escapes workspace: ${path}`);
  const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  return {doc,pos:new vscode.Position(Math.max(0,line-1),Math.max(0,column-1))};
}
function locs(root:string,result:unknown){
  const arr=Array.isArray(result)?result:result?[result]:[];
  return arr.map((l:any)=>{
    const uri=l.uri??l.targetUri; const range=l.range??l.targetSelectionRange??l.targetRange;
    return {file:toRelative(root,uri.fsPath),line:range.start.line+1,column:range.start.character+1};
  }).filter((x:any)=>!isBlockedPath(x.file));
}
export async function goDefinition(root:string,path:string,line:number,column:number){
  const {doc,pos}=await docAt(root,path,line,column);
  const r=await vscode.commands.executeCommand('vscode.executeDefinitionProvider',doc.uri,pos);
  return {definitions:locs(root,r)};
}
export async function findReferences(root:string,path:string,line:number,column:number){
  const {doc,pos}=await docAt(root,path,line,column);
  const r=await vscode.commands.executeCommand('vscode.executeReferenceProvider',doc.uri,pos);
  const refs=locs(root,r);
  return {count:refs.length,references:refs.slice(0,200)};
}
export async function renameSymbol(root:string,path:string,line:number,column:number,newName:string){
  const {doc,pos}=await docAt(root,path,line,column);
  const edit=await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider',doc.uri,pos,newName);
  if(!edit) throw new Error('Rename not available here.');
  const files=edit.entries().map(([uri])=>toRelative(root,uri.fsPath));
  if(files.some(f=>isBlockedPath(f))) throw new Error('Rename touches blocked file.');
  const choice=await vscode.window.showWarningMessage(`Muse wants to rename symbol to ${newName} in ${files.length} file(s)`,{modal:true,detail:dialogList(files)},'Apply rename');
  if(choice!=='Apply rename') throw new Error('Rename denied by user.');
  const ok=await vscode.workspace.applyEdit(edit);
  return {renamed:ok,newName,files};
}

export async function listCodeActions(root:string,path:string,line:number,column:number){
  const {doc,pos}=await docAt(root,path,line,column);
  const range=new vscode.Range(pos,pos);
  const actions=await vscode.commands.executeCommand<(vscode.CodeAction|vscode.Command)[]>('vscode.executeCodeActionProvider',doc.uri,range);
  return {count:actions?.length??0,actions:(actions??[]).map((a,i)=>({index:i,title:a.title,kind:(a as vscode.CodeAction).kind?.value??null}))};
}
export async function applyCodeAction(root:string,path:string,line:number,column:number,title:string){
  const {doc,pos}=await docAt(root,path,line,column);
  const range=new vscode.Range(pos,pos);
  const actions=await vscode.commands.executeCommand<(vscode.CodeAction|vscode.Command)[]>('vscode.executeCodeActionProvider',doc.uri,range);
  const action=(actions??[]).find(a=>a.title===title) as vscode.CodeAction|undefined;
  if(!action) throw new Error(`Code action not found: ${title}. List first.`);
  const choice=await vscode.window.showWarningMessage(`Muse wants to apply quick fix:\n\n${title}\n\nin ${path}`,{modal:true},'Apply fix');
  if(choice!=='Apply fix') throw new Error('Quick fix denied by user.');
  if(action.edit) await vscode.workspace.applyEdit(action.edit);
  if(action.command) await vscode.commands.executeCommand(action.command.command,...(action.command.arguments??[]));
  return {applied:title,path};
}

export function selectionContext(root:string){
  const ed=vscode.window.activeTextEditor;
  if(!ed) return {active:false};
  const file=toRelative(root,ed.document.uri.fsPath);
  if(isBlockedPath(file)) return {active:true,file,blocked:true};
  const sel=ed.selection;
  const text=ed.document.getText(sel);
  const line=sel.active.line;
  const from=Math.max(0,line-5), to=Math.min(ed.document.lineCount-1,line+5);
  const context=[]; for(let i=from;i<=to;i++) context.push({line:i+1,text:ed.document.lineAt(i).text});
  return {active:true,file,languageId:ed.document.languageId,isDirty:ed.document.isDirty,
    cursor:{line:sel.active.line+1,column:sel.active.character+1},
    selection:{startLine:sel.start.line+1,startColumn:sel.start.character+1,endLine:sel.end.line+1,endColumn:sel.end.character+1,text:text.slice(0,20000),truncated:text.length>20000},
    context};
}

export async function formatDocument(root:string,path:string){
  if(isBlockedPath(path)) throw new Error(`Blocked: ${path}`);
  const abs=resolveInsideWorkspace(root,path);
  if(!abs) throw new Error(`Path escapes workspace: ${path}`);
  const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  const edits=await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider',doc.uri,{tabSize:2,insertSpaces:true});
  if(!edits?.length) return {formatted:false,path,reason:'already formatted or no formatter'};
  const edit=new vscode.WorkspaceEdit(); edit.set(doc.uri,edits);
  const ok=await vscode.workspace.applyEdit(edit);
  if(ok) await doc.save();
  return {formatted:ok,path,edits:edits.length};
}

export async function workspaceSymbols(root:string,query:string){
  const syms=await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider',query);
  const list=(syms??[]).map(s=>({name:s.name,kind:vscode.SymbolKind[s.kind],container:s.containerName||null,
    file:toRelative(root,s.location.uri.fsPath),line:s.location.range.start.line+1,column:s.location.range.start.character+1}))
    .filter(s=>!s.file.startsWith('..')&&!isBlockedPath(s.file));
  return {count:list.length,symbols:list.slice(0,100)};
}

import * as fs from 'fs';
import * as path from 'path';
const SKIP=new Set(['node_modules','.git','.muse-vscode','dist','out','build','.next','target']);
async function walk(root:string,dir:string,find:string,acc:{file:string,count:number,lines:number[]}[]){
  let entries:fs.Dirent[]; try{entries=await fs.promises.readdir(dir,{withFileTypes:true});}catch{return;}
  for(const e of entries){
    if(SKIP.has(e.name)) continue;
    const full=path.join(dir,e.name); const rel=toRelative(root,full);
    if(e.isDirectory()) await walk(root,full,find,acc);
    else if(e.isFile()&&!isBlockedPath(rel)){
      try{
        const st=await fs.promises.stat(full); if(st.size>1000000) continue;
        const text=await fs.promises.readFile(full,'utf8');
        if(text.includes('\0')) continue;
        const parts=text.split(find); if(parts.length<2) continue;
        const lines:number[]=[]; text.split('\n').forEach((l,i)=>{if(l.includes(find))lines.push(i+1);});
        acc.push({file:rel,count:parts.length-1,lines:lines.slice(0,20)});
      }catch{}
    }
  }
}
export async function searchReplacePreview(root:string,find:string,replace:string){
  if(!find) throw new Error('find is required');
  const acc:{file:string,count:number,lines:number[]}[]=[];
  await walk(root,root,find,acc);
  return {find,replace,files:acc.length,totalMatches:acc.reduce((a,b)=>a+b.count,0),matches:acc.slice(0,100)};
}
export async function searchReplaceApply(root:string,find:string,replace:string){
  const preview=await searchReplacePreview(root,find,replace);
  if(!preview.files) return {applied:false,...preview};
  const summary=dialogList(preview.matches.map(m=>`${m.file} (${m.count})`));
  const choice=await vscode.window.showWarningMessage(`Muse wants to replace ${preview.totalMatches} occurrence(s) in ${preview.files} file(s)`,{modal:true,detail:dialogPreview(`"${find}" -> "${replace}"\n\n${summary}`)},'Apply replace');
  if(choice!=='Apply replace') throw new Error('Search replace denied by user.');
  for(const m of preview.matches){
    const abs=resolveInsideWorkspace(root,m.file); if(!abs) continue;
    const text=await fs.promises.readFile(abs,'utf8');
    await fs.promises.writeFile(abs,text.split(find).join(replace),'utf8');
  }
  return {applied:true,...preview};
}

import { spawn } from 'child_process';
import { assertCommandAllowed } from './terminal';
export async function runTests(root:string,command?:string){
  let cmd=command;
  if(!cmd){
    const exists=async(f:string)=>{try{await fs.promises.access(path.join(root,f));return true;}catch{return false;}};
    if(await exists('package.json')){
      try{const pkg=JSON.parse(await fs.promises.readFile(path.join(root,'package.json'),'utf8'));
        if(pkg.scripts?.test) cmd='npm test';}catch{}
    }
    if(!cmd&&await exists('pubspec.yaml')) cmd='flutter test';
    if(!cmd&&(await exists('pytest.ini')||await exists('pyproject.toml'))) cmd='pytest -q';
    if(!cmd&&await exists('Cargo.toml')) cmd='cargo test';
    if(!cmd) throw new Error('No test command detected. Pass command explicitly.');
  }
  // Same safety gate as run_terminal, for custom and auto-detected
  // commands alike: npm test runs whatever package.json says.
  cmd=await assertCommandAllowed(root,cmd,'test command');
  const shell=process.platform==='win32'?'powershell.exe':(process.env.SHELL||'/bin/sh');
  const args=process.platform==='win32'?['-NoProfile','-Command',cmd]:['-lc',cmd];
  return await new Promise((resolve)=>{
    const child=spawn(shell,args,{cwd:root});
    let out=''; const cap=(d:Buffer)=>{out+=d.toString(); if(out.length>200000) out=out.slice(-200000);};
    child.stdout.on('data',cap); child.stderr.on('data',cap);
    const timer=setTimeout(()=>child.kill('SIGTERM'),120000);
    child.on('close',(code)=>{clearTimeout(timer);
      const passed=(out.match(/(\d+)\s+(passing|passed)/i)||out.match(/pass\s+(\d+)/i)||[])[1];
      const failed=(out.match(/(\d+)\s+(failing|failed)/i)||out.match(/fail\s+(\d+)/i)||[])[1];
      resolve({command:cmd,exitCode:code,success:code===0,
        passed:passed?Number(passed):null,failed:failed?Number(failed):null,
        output:out.slice(-20000)});
    });
    child.on('error',(e)=>{clearTimeout(timer);resolve({command:cmd,exitCode:-1,success:false,output:String(e)});});
  });
}
