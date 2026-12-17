import {HOOK_EVENTS} from '../activity.mjs'
import {fileURLToPath} from 'node:url'
const path=fileURLToPath(new URL('../status_hook.py',import.meta.url))
const command="/usr/bin/python3 '"+path.replaceAll("'","'\\''")+"'"
const hooks=Object.fromEntries(HOOK_EVENTS.map(name=>[name,[{hooks:[{type:'command',command}]}]]))
console.log(JSON.stringify({hooks},null,2))
