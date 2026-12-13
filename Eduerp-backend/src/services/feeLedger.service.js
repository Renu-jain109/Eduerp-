'use strict';
const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });
const MODES = new Set(['cash','upi','card','bank_transfer','cheque','net_banking']);
function cents(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) throw fail(400, 'Enter a valid amount with at most two decimal places.');
  const [whole, fraction=''] = text.split('.');
  const amount = Number(whole) * 100 + Number((fraction + '00').slice(0,2));
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 999999999999) throw fail(400, 'Amount is outside the permitted range.');
  return amount;
}
const decimal = n => (n / 100).toFixed(2);
async function tx(fn) {
  for (let attempt = 0; ; attempt++) {
    const c = await db.getConnection();
    try { await c.beginTransaction(); const out = await fn(c); await c.commit(); return out; }
    catch (error) {
      await c.rollback();
      if (error.code === 'ER_DUP_ENTRY') throw fail(409, 'Duplicate payment request, receipt or payment reference.');
      if (error.code !== 'ER_LOCK_DEADLOCK' || attempt >= 2) throw error;
    } finally { c.release(); }
    await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1)));
  }
}
async function collect(input, actor) {
  if(actor?.role!=='admin' || !Number.isSafeInteger(Number(actor.id)) || Number(actor.id)<1) throw fail(403,'Forbidden.');
  const amount=cents(input.amount), dueId=Number(input.due_id), key=String(input.idempotency_key || '').toLowerCase();
  const failed = input.status === 'failed';
  if (input.status && !['received', 'failed'].includes(input.status)) throw fail(400, 'Invalid payment status.');
  if (!Number.isSafeInteger(dueId) || dueId<1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)) throw fail(400,'A valid due and idempotency key are required.');
  if (!MODES.has(input.mode)) throw fail(400,'Select a valid payment mode.');
  const reference=typeof input.reference_no==='string' ? input.reference_no.trim() || null : null;
  if (reference && reference.length>80) throw fail(400,'Reference is too long.');
  if (!failed && input.mode!=='cash' && !reference) throw fail(400,'Enter a reference for non-cash payments.');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(input.paid_at || ''))) throw fail(400,'Enter a valid payment time.');
  const timestamp=new Date(input.paid_at.replace(' ','T'));const parts=input.paid_at.match(/\d+/g).map(Number);
  if(Number.isNaN(timestamp.getTime()) || timestamp.getFullYear()!==parts[0] || timestamp.getMonth()+1!==parts[1] || timestamp.getDate()!==parts[2] || timestamp.getHours()!==parts[3] || timestamp.getMinutes()!==parts[4] || timestamp.getSeconds()!==parts[5] || timestamp.getTime()>Date.now()+300000)throw fail(400,'Payment time must be valid and cannot be in the future.');
  const note=typeof input.note==='string' ? input.note.trim() || null : null;if(note && note.length>500)throw fail(400,'Note is too long.');
  return tx(async c=>{
    const [[old]]=await c.execute("SELECT id,due_id,amount,mode,reference_no,note,status,created_by,DATE_FORMAT(paid_at,'%Y-%m-%d %H:%i:%s') paid_at FROM fee_payments WHERE idempotency_key=? FOR UPDATE",[key]);
    if(old){if(Number(old.created_by)!==Number(actor.id) || Number(old.due_id)!==dueId || cents(old.amount)!==amount || old.mode!==input.mode || (old.reference_no||null)!==reference || (old.note||null)!==note || (old.status==='failed')!==failed || old.paid_at!==input.paid_at)throw fail(409,'Idempotency key belongs to a different payment.');return {id:Number(old.id),repeated:true};}
    const [[due]]=await c.execute('SELECT id,student_id,amount,amount_paid,status FROM fee_dues WHERE id=? FOR UPDATE',[dueId]);
    if(!due)throw fail(404,'Due not found.');if(due.status!=='open')throw fail(409,'Due is not open.');
    const total=cents(due.amount), paid=Number(due.amount_paid)===0?0:cents(due.amount_paid);
    if(amount>total-paid)throw fail(409,'Amount exceeds the outstanding balance.');
    const newPaid=paid+amount, outcome=newPaid===total?'paid':'partial';
    if (failed) {
      const [inserted] = await c.execute("INSERT INTO fee_payments (due_id,student_id,idempotency_key,amount,mode,reference_no,paid_at,note,outcome,status,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,NULL,'failed',?,?)", [dueId,due.student_id,key,decimal(amount),input.mode,reference,input.paid_at,note,actor.id,actor.id]);
      await c.execute("INSERT INTO fee_events (payment_id,due_id,student_id,action,amount,description,performed_by,performer_name) VALUES (?,?,?,'payment_failed',?,'Payment attempt failed.',?,?)",[inserted.insertId,dueId,due.student_id,decimal(amount),actor.id,actor.name||null]);
      return {id:Number(inserted.insertId),receipt_no:null,repeated:false};
    }
    const [inserted]=await c.execute('INSERT INTO fee_payments (due_id,student_id,idempotency_key,amount,mode,reference_no,paid_at,note,outcome,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[dueId,due.student_id,key,decimal(amount),input.mode,reference,input.paid_at,note,outcome,actor.id,actor.id]);
    const receipt=`RCPT-${String(inserted.insertId).padStart(8,'0')}`;
    await c.execute('UPDATE fee_payments SET receipt_no=? WHERE id=?',[receipt,inserted.insertId]);
    await c.execute('UPDATE fee_dues SET amount_paid=?,updated_by=? WHERE id=?',[decimal(newPaid),actor.id,dueId]);
    await c.execute('INSERT INTO fee_events (payment_id,due_id,student_id,action,amount,description,performed_by,performer_name) VALUES (?,?,?,?,?,?,?,?)',[inserted.insertId,dueId,due.student_id,'payment_received',decimal(amount),`${receipt}: payment received.`,actor.id,actor.name||null]);
    return {id:Number(inserted.insertId),receipt_no:receipt,repeated:false};
  });
}
async function reverse(id,reason,kind,actor) {
  if(actor?.role!=='admin' || !Number.isSafeInteger(Number(actor.id)) || Number(actor.id)<1) throw fail(403,'Forbidden.');
  if(!['reversed','refunded'].includes(kind) || typeof reason!=='string' || reason.trim().length<3 || reason.length>255)throw fail(400,'Enter a valid reversal or refund reason.');
  return tx(async c=>{
    const [[p]]=await c.execute('SELECT id,due_id,student_id,amount,status,reconciled_at,receipt_no FROM fee_payments WHERE id=? FOR UPDATE',[id]);
    if(!p)throw fail(404,'Payment not found.'); if(p.status!=='received')throw fail(409,'Payment is already reversed or refunded.'); if(p.reconciled_at)throw fail(409,'Undo reconciliation before this action.');
    const [[due]]=await c.execute('SELECT id,amount_paid FROM fee_dues WHERE id=? FOR UPDATE',[p.due_id]);
    if(!due)throw fail(409,'Payment due is missing.'); const paid=Number(due.amount_paid)===0?0:cents(due.amount_paid), amount=cents(p.amount); if(paid<amount)throw fail(409,'Due balance is inconsistent.');
    await c.execute('UPDATE fee_payments SET status=?,reversed_at=NOW(),reversal_reason=?,updated_by=? WHERE id=?',[kind,reason.trim(),actor.id,id]);
    await c.execute('UPDATE fee_dues SET amount_paid=?,updated_by=? WHERE id=?',[decimal(paid-amount),actor.id,p.due_id]);
    await c.execute('INSERT INTO fee_events (payment_id,due_id,student_id,action,amount,description,performed_by,performer_name) VALUES (?,?,?,?,?,?,?,?)',[id,p.due_id,p.student_id,kind==='refunded'?'payment_refunded':'payment_reversed',decimal(amount),`${p.receipt_no}: ${kind}. ${reason.trim()}`.slice(0,255),actor.id,actor.name||null]);
    return {id:Number(id)};
  });
}
module.exports={cents,decimal,collect,reverse};
