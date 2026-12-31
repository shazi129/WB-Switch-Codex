const assert = require('node:assert/strict')
const Module = require('node:module')
const handlers = {}, logs = []
let selection = 0, approved = true, present = true, calls = 0, invalid = false
const vscode = {
  workspace: {}, extensions: { getExtension: () => ({activate: async()=>{},packageJSON:{version:'mock'}}) },
  window: {
    createOutputChannel: () => ({appendLine:s=>logs.push(s), show:()=>{}}),
    showQuickPick: async items=>items[selection],
    showInputBox: async o=>o.value,
    showWarningMessage: async ()=>approved?'Run':undefined
  },
  commands: {
    registerCommand:(name,fn)=>{handlers[name]=fn},
    getCommands:async()=>present?['tencentcloud.codingcopilot.backgroundLLM.chat']:[],
    executeCommand:async (cmd,opts)=>{
      calls++
      assert.equal(cmd,'tencentcloud.codingcopilot.backgroundLLM.chat')
      const m=opts.messages
      if(selection===2)return 'PEAR42'
      if(m.length===1)return selection===0?'OK':invalid?'{"tool":"shell"}':'{"tool":"add","a":17,"b":26}'
      assert.deepEqual(m.map(x=>x.role),['user','assistant','user'])
      return selection===0?m[0].content.match(/JADE-\w+/)[0]:'43 '+m[2].content.match(/"receipt":"(\w+)"/)[1]
    }
  }
}
const load=Module._load
Module._load=function(id,...args){return id==='vscode'?vscode:load.call(this,id,...args)}
require('./index.js').activate({subscriptions:[]})
Module._load=load
async function test(){
  const run=handlers['wbSwitchCodex.test']
  await handlers['wbSwitchCodex.inspect']()
  assert.equal(calls,0)
  for(selection=0;selection<3;selection++){await run();assert.match(logs.at(-1),/ PASS$/)}
  assert.equal(calls,5)
  selection=1;invalid=true;await run();assert.match(logs.at(-1),/FAIL:/)
  approved=false;await run();assert.match(logs.at(-1),/CANCELLED/)
  approved=true;present=false;await run();assert.match(logs.at(-1),/COMMAND_MISSING/)
  vscode.workspace.workspaceFolders=[{}];await run();assert.match(logs.at(-1),/USE_EMPTY_WINDOW/)
  assert.equal(calls,6)
  console.log('PASS: 8 offline checks, no real model calls')
}
test().catch(e=>{console.error(e);process.exitCode=1})
