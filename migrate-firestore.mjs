// 極豐 APP：把舊 Firebase 專案 (mydatabase-66a3a) 的 Firestore 資料搬到你自己的專案
// 用法：
//   1) npm i firebase firebase-admin
//   2) 把新專案的服務帳戶金鑰存成 ./new-service-account.json
//   3) node migrate-firestore.mjs --dry      先只讀舊資料、備份 JSON、看筆數（不寫入）
//   4) node migrate-firestore.mjs            正式寫入新專案並核對筆數
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getFirestore, collection, getDocs } from 'firebase/firestore';
import { initializeApp as initAdmin, cert } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, Timestamp } from 'firebase-admin/firestore';
import fs from 'node:fs';

const DRY = process.argv.includes('--dry');

// 舊專案（沿用 app.jsx 裡的設定）
const oldApp = initializeApp({
  apiKey: 'AIzaSyAfRqL4VEB4zHWvQqhpMMZoa82Oe_KbxhU',
  authDomain: 'mydatabase-66a3a.firebaseapp.com',
  projectId: 'mydatabase-66a3a',
  storageBucket: 'mydatabase-66a3a.firebasestorage.app',
  messagingSenderId: '335729896817',
  appId: '1:335729896817:web:78098d5189dcd5ca0b5ad0',
});
const oldAuth = getAuth(oldApp);
const oldDb = getFirestore(oldApp);

const COLLECTIONS = [
  'user', 'temp_user', 'case_record', 'activity_record',
  'customers', 'customer_relationships', 'pipeline_deals',
  'schedule_events', 'recurring_rules',
  'personal_todos', 'personal_goals',
  'knowledge_articles', 'announcements', 'announcement_images',
  'daily_suggestions', 'training_checklists', 'settings',
  'ig_follower_logs', 'bingo_cards',
];

// 前端 SDK 的 Timestamp → Admin SDK 的 Timestamp；其餘遞迴複製
const isTs = (v) => v && typeof v === 'object' && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number' && typeof v.toDate === 'function';
const convert = (v) => {
  if (isTs(v)) return Timestamp.fromMillis(v.seconds * 1000 + Math.floor(v.nanoseconds / 1e6));
  if (Array.isArray(v)) return v.map(convert);
  if (v && typeof v === 'object') {
    if (typeof v.path === 'string' && typeof v.firestore === 'object') return v.path; // 文件參照改存路徑字串
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, convert(x)]));
  }
  return v;
};
// 備份用 JSON：Timestamp 轉成 { __ts: ISO字串 }
const toJson = (v) => {
  if (isTs(v)) return { __ts: v.toDate().toISOString() };
  if (Array.isArray(v)) return v.map(toJson);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
  return v;
};

console.log('登入舊專案（匿名）…');
await signInAnonymously(oldAuth);

const dump = {};
const counts = {};
for (const name of COLLECTIONS) {
  try {
    const snap = await getDocs(collection(oldDb, name));
    dump[name] = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    counts[name] = dump[name].length;
    console.log(`讀取 ${name}: ${counts[name]} 筆`);
  } catch (e) {
    dump[name] = [];
    counts[name] = -1;
    console.log(`讀取 ${name} 失敗: ${e.code || e.message}`);
  }
}
fs.writeFileSync('backup-old-firestore.json', JSON.stringify(Object.fromEntries(Object.entries(dump).map(([k, arr]) => [k, arr.map((x) => ({ id: x.id, data: toJson(x.data) }))])), null, 1));
console.log('已備份到 backup-old-firestore.json');

if (DRY) { console.log('--dry 模式：不寫入新專案。'); process.exit(0); }

initAdmin({ credential: cert(JSON.parse(fs.readFileSync('./new-service-account.json', 'utf8'))) });
const newDb = getAdminFirestore();

for (const name of COLLECTIONS) {
  const docs = dump[name];
  for (let i = 0; i < docs.length; i += 400) {
    const batch = newDb.batch();
    docs.slice(i, i + 400).forEach((d) => batch.set(newDb.collection(name).doc(d.id), convert(d.data)));
    await batch.commit();
  }
  console.log(`寫入 ${name}: ${docs.length} 筆`);
}

console.log('\n核對筆數（舊 / 新）');
let ok = true;
for (const name of COLLECTIONS) {
  const n = (await newDb.collection(name).count().get()).data().count;
  const flag = counts[name] === n ? 'OK' : '不一致！';
  if (counts[name] !== n) ok = false;
  console.log(`${name.padEnd(24)} ${String(counts[name]).padStart(5)} / ${String(n).padStart(5)}  ${flag}`);
}
console.log(ok ? '\n全部一致，可以切換 firebaseConfig。' : '\n有集合筆數不一致，請先檢查再切換。');
