import test from 'node:test'
import assert from 'node:assert/strict'
import {museQuota, gemView} from '../quota.mjs'
test('weekly usage is separate from extra tokens',()=>{
 const q=museQuota('周限额重置时间：2月8日 已使用 34% 额外的使用额度 已使用 0%（剩余 20 亿个词元）')
 assert.equal(q.items[0].value,66)
 assert.equal(q.extra,'20亿')
 assert.equal(museQuota('额外的使用额度 已使用 0%'),null)
})
test('Gemini windows keep their labels',()=>{
 assert.deepEqual(gemView('Weekly Limit Remaining 80% Five Hour Limit Remaining 15%').items.map(x=>x.value),[15,80])
 assert.equal(gemView('Weekly Limit Remaining 120%'),null)
})
