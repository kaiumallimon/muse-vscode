import * as vscode from 'vscode';
import { exec } from 'child_process';
import {
  autopilotConfig,
  autopilotTerminalOn,
  isDestructiveCommand,
  isSafeCommand,
  auditLog,
} from './autopilot';

let sessionAllowed = false;

const BLOCKED: RegExp[] = [
  /\bformat\s+[a-z]:/i,
  /\bdel\s+\/[sq]/i,
  /\brm\s+-rf\s+[/~]/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\breg\s+delete\b/i,
  /\bcipher\s+\/w/i,
  /\bdiskpart\b/i,
  /\bmkfs\b/i,
  /:\(\)\s*\{/,
];

export interface TerminalResult {
  command: string;
  cwd: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export async function runTerminalCommand(
  root: string,
  command: string,
  timeoutSeconds = 60,
): Promise<TerminalResult> {
  const cmd = command.trim();
  if (!cmd) throw new Error('Empty command.');
  if (BLOCKED.some((re) => re.test(cmd))) {
    throw new Error('Command blocked by muse-vscode safety list.');
  }

  // Autopilot: skip approval only within scope. Destructive commands and
  // anything touching .env always ask, no exceptions.
  const destructive = isDestructiveCommand(cmd);
  let autopiloted = false;
  if (!destructive && autopilotTerminalOn()) {
    const scope = autopilotConfig().terminalScope;
    if (scope === 'all' || isSafeCommand(cmd)) {
      autopiloted = true;
    }
  }
  if (autopiloted) {
    await auditLog(root, { action: 'terminal', command: cmd, autopilot: true });
  }

  if (!autopiloted && (destructive || !sessionAllowed)) {
    const choice = await vscode.window.showWarningMessage(
      `Muse wants to run a terminal command${destructive ? ' (DESTRUCTIVE - always asks)' : ''}:\n\n${cmd}\n\nin ${root}`,
      { modal: true },
      'Run once',
      'Allow for this session',
    );
    if (choice === 'Allow for this session') {
      sessionAllowed = true;
    } else if (choice !== 'Run once') {
      throw new Error('Command denied by user.');
    }
  }

  const timeoutMs = Math.min(Math.max(timeoutSeconds, 1), 300) * 1000;
  return new Promise((resolve) => {
    exec(
      cmd,
      { cwd: root, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const e = err as (Error & { code?: number; killed?: boolean }) | null;
        resolve({
          command: cmd,
          cwd: root,
          exitCode: e ? (typeof e.code === 'number' ? e.code : null) : 0,
          stdout: stdout.toString().slice(-100_000),
          stderr: stderr.toString().slice(-20_000),
          timedOut: Boolean(e?.killed),
        });
      },
    );
  });
}

// Visible terminal jobs: run in a real VS Code terminal the user watches.
interface Job { id:string; command:string; terminal:vscode.Terminal; output:string; done:boolean; exitCode:number|null; startedAt:number }
const jobs=new Map<string,Job>();
let jobSeq=0;
export async function startJob(root:string,command:string):Promise<unknown>{
  const cmd=command.trim(); if(!cmd) throw new Error('Empty command.');
  if(BLOCKED.some(re=>re.test(cmd))) throw new Error('Command blocked by muse-vscode safety list.');
  const destructive=isDestructiveCommand(cmd);
  let autopiloted=false;
  if(!destructive&&autopilotTerminalOn()){const scope=autopilotConfig().terminalScope; if(scope==='all'||isSafeCommand(cmd)) autopiloted=true;}
  if(autopiloted) await auditLog(root,{action:'terminal-job',command:cmd,autopilot:true});
  if(!autopiloted&&(destructive||!sessionAllowed)){
    const choice=await vscode.window.showWarningMessage(`Muse wants to run a visible terminal job${destructive?' (DESTRUCTIVE - always asks)':''}:\n\n${cmd}\n\nin ${root}`,{modal:true},'Run once','Allow for this session');
    if(choice==='Allow for this session') sessionAllowed=true;
    else if(choice!=='Run once') throw new Error('Command denied by user.');
  }
  const id=`job-${++jobSeq}`;
  const writeEmitter=new vscode.EventEmitter<string>();
  const job:Job={id,command:cmd,terminal:undefined as unknown as vscode.Terminal,output:'',done:false,exitCode:null,startedAt:Date.now()};
  const { spawn }=await import('child_process');
  const shell=process.platform==='win32'?'powershell.exe':(process.env.SHELL||'/bin/sh');
  const args=process.platform==='win32'?['-NoProfile','-Command',cmd]:['-lc',cmd];
  const child=spawn(shell,args,{cwd:root});
  const pty:vscode.Pseudoterminal={
    onDidWrite:writeEmitter.event,
    open:()=>{writeEmitter.fire(`\x1b[36m$ ${cmd}\x1b[0m\r\n`);},
    close:()=>{if(!job.done) child.kill();},
    handleInput:(data)=>{if(data==='\x03') child.kill('SIGINT');},
  };
  job.terminal=vscode.window.createTerminal({name:`Muse ${id}`,pty});
  job.terminal.show(true);
  const push=(chunk:Buffer)=>{const s=chunk.toString(); job.output=(job.output+s).slice(-200000); writeEmitter.fire(s.replace(/\n/g,'\r\n'));};
  child.stdout.on('data',push); child.stderr.on('data',push);
  child.on('close',(code)=>{job.done=true; job.exitCode=code; writeEmitter.fire(`\r\n\x1b[36m[exit ${code}]\x1b[0m\r\n`);});
  jobs.set(id,job);
  return {id,command:cmd,visible:true};
}
export function jobStatus(id:string):unknown{
  const job=jobs.get(id); if(!job) throw new Error(`Unknown job: ${id}`);
  return {id:job.id,command:job.command,done:job.done,exitCode:job.exitCode,output:job.output.slice(-50000)};
}
export function listJobs():unknown{
  return {jobs:[...jobs.values()].map(j=>({id:j.id,command:j.command,done:j.done,exitCode:j.exitCode}))};
}
export function killJob(id:string):unknown{
  const job=jobs.get(id); if(!job) throw new Error(`Unknown job: ${id}`);
  job.terminal.dispose(); job.done=true;
  return {id,killed:true};
}
