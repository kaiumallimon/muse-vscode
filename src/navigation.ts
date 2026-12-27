
import * as vscode from 'vscode';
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
  const choice=await vscode.window.showWarningMessage(`Muse wants to rename symbol to ${newName} in ${files.length} file(s):\n\n${files.join('\n')}`,{modal:true},'Apply rename');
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
