import net from 'node:net';
import assert from 'node:assert/strict';
const host='192.168.1.191',base=`http://${host}:4173`;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function activate(protocol){const r=await fetch(`${base}/api/output/pjm`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({active:true,protocol,parameter:'Load',unit:'MW',values:[101,102,103]})});assert.equal(r.status,200);return r.json()}
const utf=s=>{const b=Buffer.from(s),n=Buffer.alloc(2);n.writeUInt16BE(b.length);return Buffer.concat([n,b])};
function mqttPacket(type,body){return Buffer.concat([Buffer.from([type,body.length]),body])}
await activate('REST API');let event=await(await fetch(`${base}/api/telemetry/pjm`)).json();assert.equal(event.value,101);console.log('REST passed');
await activate('TCP/IP');await new Promise((resolve,reject)=>{const s=net.connect(4174,host);s.setTimeout(5000);s.on('data',d=>{if(d.toString().includes('"instrument":"pjm"')){s.destroy();resolve()}});s.on('error',reject);s.on('timeout',()=>reject(Error('TCP timeout')))});console.log('TCP passed');
await activate('WebSocket');await new Promise((resolve,reject)=>{const ws=new WebSocket(`ws://${host}:4173/ws/pjm`);const timer=setTimeout(()=>reject(Error('WebSocket timeout')),5000);ws.onmessage=e=>{clearTimeout(timer);assert.equal(JSON.parse(e.data).instrument,'pjm');ws.close();resolve()};ws.onerror=reject});console.log('WebSocket passed');
const subscribed=new Promise((resolve,reject)=>{const socket=net.connect(1883,host);socket.setTimeout(8000);socket.on('error',reject);socket.on('timeout',()=>reject(Error('MQTT timeout')));socket.on('connect',()=>socket.write(mqttPacket(0x10,Buffer.concat([utf('MQTT'),Buffer.from([4,2,0,30]),utf('mastertwinex-verifier')]))));socket.on('data',buf=>{if(buf[0]===0x20){socket.write(mqttPacket(0x82,Buffer.concat([Buffer.from([0,1]),utf('mastertwinex/pjm/telemetry'),Buffer.from([0])])))}else if(buf[0]===0x30){socket.destroy();resolve(buf.toString())}})});
await activate('MQTT');await subscribed;console.log('MQTT passed');
await fetch(`${base}/api/output/pjm`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({active:false})});
