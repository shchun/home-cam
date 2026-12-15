import { OAuth2Client } from 'google-auth-library';

export function googleVerifier(clientId) {
  const client=new OAuth2Client(clientId);
  return async credential=>(await client.verifyIdToken({idToken:credential,audience:clientId})).getPayload();
}

export function allowedGoogleAccount(payload,clientId,allowedEmails,now=Date.now()) {
  if(!payload || payload.aud!==clientId || !['accounts.google.com','https://accounts.google.com'].includes(payload.iss))return false;
  if(typeof payload.exp!=='number' || payload.exp<=now/1000 || typeof payload.sub!=='string' || !payload.sub)return false;
  if(payload.email_verified!==true || typeof payload.email!=='string')return false;
  const email=payload.email.toLowerCase();
  // Google is authoritative for Gmail and verified Workspace addresses.
  if(!email.endsWith('@gmail.com') && !payload.hd)return false;
  return allowedEmails.has(email);
}
