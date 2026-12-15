export function localCandidate(value) {
  if(typeof value!=='string')return false;
  const fields=value.trim().split(/\s+/);
  if(fields.length<8 || fields[6]!=='typ' || fields[7]!=='host')return false;
  const ip=fields[4];
  if(/^[a-z0-9-]+\.local$/i.test(ip))return true;
  const octets=ip.split('.').map(Number);
  if(octets.length!==4 || octets.some(n=>!Number.isInteger(n)||n<0||n>255))return false;
  return octets[0]===10 || (octets[0]===192 && octets[1]===168) || (octets[0]===172 && octets[1]>=16 && octets[1]<=31);
}
export function localSdp(sdp) {
  return sdp.split(/\r?\n/).filter(line=>!line.startsWith('a=candidate:') || localCandidate(line.slice(2))).join('\r\n');
}
import { isIP } from 'node:net';

export function clientAddress(req, trustProxy=false) {
  const remote=(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
  if(trustProxy && (remote==='127.0.0.1' || remote==='::1')) {
    const forwarded=req.headers['x-forwarded-for'];
    return typeof forwarded==='string' && isIP(forwarded.trim()) ? forwarded.trim() : null;
  }
  return isIP(remote) ? remote : null;
}

