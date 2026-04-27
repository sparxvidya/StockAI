/**
 * StockAI Platform — v3.0
 * Production-ready: Real OTP email (Resend), Google OAuth, no demo hints
 *
 * Environment variables:
 *   CLAUDE_API_KEY      — Anthropic Claude key (sk-ant-...)
 *   RESEND_API_KEY      — Resend.com email key (re_...) for OTP emails
 *   GOOGLE_CLIENT_ID    — Google OAuth2 Client ID
 *   GOOGLE_CLIENT_SECRET— Google OAuth2 Client Secret
 *   BASE_URL            — Your server URL e.g. http://localhost:4000
 *   PORT                — Server port (default 4000)
 *
 * Run: node server.js
 */

// ─── Auto-load .env file ──────────────────────────────────────────────────────
// Reads KEY=VALUE pairs from .env file in the same directory as server.js
(function loadEnv() {
  var fs = require('fs'), path = require('path');
  var envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  var lines = fs.readFileSync(envPath, 'utf8').split('\n');
  lines.forEach(function(line) {
    line = line.trim();
    if (!line || line.startsWith('#')) return;
    var idx = line.indexOf('=');
    if (idx === -1) return;
    var key = line.slice(0, idx).trim();
    var val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !process.env[key]) process.env[key] = val;
  });
  console.log('[.env] Loaded configuration from .env file');
})();

const http   = require('http');
const https  = require('https');
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');

const PORT          = parseInt(process.env.PORT || '4000');
// JWT secret is generated once and saved to secret.key file
// This ensures tokens stay valid across server restarts
const JWT_SECRET = (function() {
  var secretFile = require('path').join(__dirname, 'secret.key');
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  try {
    return require('fs').readFileSync(secretFile, 'utf8').trim();
  } catch(e) {
    var secret = 'stockai-jwt-' + require('crypto').randomBytes(32).toString('hex');
    require('fs').writeFileSync(secretFile, secret, 'utf8');
    console.log('[secret.key] Generated and saved JWT secret');
    return secret;
  }
})();
const BASE_URL      = process.env.BASE_URL   || 'http://localhost:' + PORT;
let   CLAUDE_KEY    = process.env.CLAUDE_API_KEY     || '';
const RESEND_KEY    = process.env.RESEND_API_KEY     || '';
const G_CLIENT_ID   = process.env.GOOGLE_CLIENT_ID   || '';
const G_CLIENT_SEC  = process.env.GOOGLE_CLIENT_SECRET || '';
const CLAUDE_MODEL  = 'claude-sonnet-4-20250514';
const ADMIN_SECRET  = process.env.ADMIN_SECRET || 'StockAI@Admin2024';  // change this!


// ─── In-Memory Database ────────────────────────────────────────────────────────
// ── Persistent JSON database ─────────────────────────────────────────────────
// All user data is saved to stockai_data.json on every write
// This means data survives server restarts
const DB_FILE = require('path').join(__dirname, 'stockai_data.json');

function loadDB() {
  try {
    var raw = require('fs').readFileSync(DB_FILE, 'utf8');
    var saved = JSON.parse(raw);
    console.log('[DB] Loaded from stockai_data.json (' + (saved.users||[]).length + ' users, ' + (saved.transactions||[]).length + ' transactions)');
    return {
      users:        saved.users        || [],
      portfolios:   saved.portfolios   || [],
      watchlists:   saved.watchlists   || [],
      transactions: saved.transactions || [],
      otpStore:     saved.otpStore     || {},
      oauthState:   {},
      nextId:       saved.nextId       || 1
    };
  } catch(e) {
    console.log('[DB] No existing data file — starting fresh');
    return { users:[], portfolios:[], watchlists:[], transactions:[], otpStore:{}, oauthState:{}, nextId:1 };
  }
}

function saveDB() {
  try {
    var toSave = { users:DB.users, portfolios:DB.portfolios, watchlists:DB.watchlists, transactions:DB.transactions, otpStore:DB.otpStore, nextId:DB.nextId };
    require('fs').writeFileSync(DB_FILE, JSON.stringify(toSave), 'utf8');
  } catch(e) { console.error('[DB] Save error:', e.message); }
}

const DB = loadDB();

// ─── 20 NSE Stocks ────────────────────────────────────────────────────────────
const STOCKS = {
  RELIANCE:   { symbol:'RELIANCE',   name:'Reliance Industries Ltd',         market:'NSE', sector:'Energy',        price:2854.70, prev:2820.00, chg:1.23,  pe:28.5, eps:100.17, high52:2973.45, low52:2220.30, vol:8420000 },
  TCS:        { symbol:'TCS',        name:'Tata Consultancy Services',        market:'NSE', sector:'Technology',    price:3521.40, prev:3490.00, chg:0.90,  pe:32.1, eps:109.70, high52:4255.00, low52:3056.05, vol:3210000 },
  INFY:       { symbol:'INFY',       name:'Infosys Ltd',                      market:'NSE', sector:'Technology',    price:1483.25, prev:1465.00, chg:1.25,  pe:26.4, eps:56.18,  high52:1903.00, low52:1351.40, vol:7150000 },
  HDFCBANK:   { symbol:'HDFCBANK',   name:'HDFC Bank Ltd',                    market:'NSE', sector:'Banking',       price:1624.80, prev:1605.00, chg:1.23,  pe:20.8, eps:78.11,  high52:1880.00, low52:1363.45, vol:9320000 },
  ICICIBANK:  { symbol:'ICICIBANK',  name:'ICICI Bank Ltd',                   market:'NSE', sector:'Banking',       price:982.35,  prev:972.00,  chg:1.06,  pe:18.5, eps:53.10,  high52:1257.00, low52:888.65,  vol:11200000},
  SBIN:       { symbol:'SBIN',       name:'State Bank of India',              market:'NSE', sector:'Banking',       price:627.90,  prev:618.00,  chg:1.60,  pe:12.3, eps:51.05,  high52:912.00,  low52:543.20,  vol:15400000},
  WIPRO:      { symbol:'WIPRO',      name:'Wipro Ltd',                        market:'NSE', sector:'Technology',    price:452.15,  prev:447.00,  chg:1.15,  pe:22.1, eps:20.46,  high52:571.00,  low52:385.00,  vol:6320000 },
  BAJFINANCE: { symbol:'BAJFINANCE', name:'Bajaj Finance Ltd',                market:'NSE', sector:'Finance',       price:6823.50, prev:6750.00, chg:1.09,  pe:35.2, eps:193.85, high52:8192.00, low52:6187.80, vol:1840000 },
  TATAMOTORS: { symbol:'TATAMOTORS', name:'Tata Motors Ltd',                  market:'NSE', sector:'Automobile',    price:925.40,  prev:910.00,  chg:1.69,  pe:15.6, eps:59.32,  high52:1179.00, low52:630.05,  vol:14500000},
  ADANIENT:   { symbol:'ADANIENT',   name:'Adani Enterprises Ltd',            market:'NSE', sector:'Conglomerate',  price:2463.00, prev:2420.00, chg:1.78,  pe:45.8, eps:53.77,  high52:3743.90, low52:2025.85, vol:3650000 },
  HINDUNILVR: { symbol:'HINDUNILVR', name:'Hindustan Unilever Ltd',           market:'NSE', sector:'FMCG',          price:2361.70, prev:2335.00, chg:1.14,  pe:55.3, eps:42.71,  high52:2832.00, low52:2172.55, vol:2180000 },
  MARUTI:     { symbol:'MARUTI',     name:'Maruti Suzuki India Ltd',          market:'NSE', sector:'Automobile',    price:10540.00,prev:10420.00,chg:1.15,  pe:24.7, eps:426.72, high52:13680.00,low52:9217.00, vol:890000  },
  SUNPHARMA:  { symbol:'SUNPHARMA',  name:'Sun Pharmaceutical Industries',    market:'NSE', sector:'Pharma',        price:1258.45, prev:1238.00, chg:1.65,  pe:30.5, eps:41.26,  high52:1960.00, low52:1070.05, vol:5340000 },
  ONGC:       { symbol:'ONGC',       name:'Oil and Natural Gas Corporation',  market:'NSE', sector:'Energy',        price:272.50,  prev:267.00,  chg:2.06,  pe:8.4,  eps:32.44,  high52:345.00,  low52:155.25,  vol:21500000},
  NTPC:       { symbol:'NTPC',       name:'NTPC Ltd',                         market:'NSE', sector:'Utilities',     price:357.30,  prev:352.00,  chg:1.51,  pe:14.2, eps:25.16,  high52:448.45,  low52:224.45,  vol:18200000},
  LTIM:       { symbol:'LTIM',       name:'LTIMindtree Ltd',                  market:'NSE', sector:'Technology',    price:5234.00, prev:5160.00, chg:1.43,  pe:38.4, eps:136.30, high52:7500.00, low52:4592.90, vol:1120000 },
  AXISBANK:   { symbol:'AXISBANK',   name:'Axis Bank Ltd',                    market:'NSE', sector:'Banking',       price:1128.60, prev:1108.00, chg:1.86,  pe:17.9, eps:63.05,  high52:1339.65, low52:995.00,  vol:8760000 },
  NESTLEIND:  { symbol:'NESTLEIND',  name:'Nestle India Ltd',                 market:'NSE', sector:'FMCG',          price:22640.00,prev:22350.00,chg:1.30,  pe:78.2, eps:289.51, high52:27142.00,low52:19800.00,vol:240000  },
  DRREDDY:    { symbol:'DRREDDY',    name:'Dr Reddys Laboratories',           market:'NSE', sector:'Pharma',        price:5842.00, prev:5760.00, chg:1.42,  pe:28.9, eps:202.15, high52:7272.00, low52:4595.65, vol:1380000 },
  POWERGRID:  { symbol:'POWERGRID',  name:'Power Grid Corporation of India',  market:'NSE', sector:'Utilities',     price:292.40,  prev:288.00,  chg:1.53,  pe:16.8, eps:17.41,  high52:366.20,  low52:214.35,  vol:12400000}
};

const STOCK_NEWS = {
  RELIANCE:   [{h:'Jio adds record 8.2M subscribers in Q3',s:'Telecom growth boosts consolidated revenue outlook',t:'2h ago',up:true},{h:'RIL green energy crosses Rs 75,000 crore investment',s:'Renewable push aligns with government PLI scheme',t:'5h ago',up:true},{h:'Retail segment reports 18% YoY growth',s:'JioMart and offline stores drive consumer expansion',t:'1d ago',up:true}],
  TCS:        [{h:'TCS wins $500M deal from European banking giant',s:'Largest deal win of FY24 boosts order book to all-time high',t:'3h ago',up:true},{h:'Q3 net profit rises 8.2% to Rs 11,735 crore',s:'Margin expansion and deal ramp-up beat analyst estimates',t:'1d ago',up:true},{h:'Attrition falls to 12.5%, lowest in 6 quarters',s:'Talent retention improves amid global IT slowdown',t:'2d ago',up:true}],
  INFY:       [{h:'Infosys raises FY24 revenue guidance to 1.5–2%',s:'Strong deal wins in financial services and retail verticals',t:'4h ago',up:true},{h:'AI platform launched with Google Cloud partnership',s:'GenAI to accelerate enterprise digital transformation',t:'1d ago',up:true},{h:'Europe revenue declines 3% on discretionary cuts',s:'Macro headwinds in key market raise short-term concerns',t:'2d ago',up:false}],
  HDFCBANK:   [{h:'Loan book grows 15% YoY to Rs 24.8 lakh crore',s:'Retail and SME segments driving robust credit growth',t:'2h ago',up:true},{h:'NPA ratio improves to 1.24%, best in 5 years',s:'Asset quality strengthens as stressed assets recover',t:'6h ago',up:true},{h:'RBI approves 200 new branch expansion',s:'New branches in Tier 2 and Tier 3 cities',t:'1d ago',up:true}],
  SBIN:       [{h:'SBI reports record profit of Rs 16,884 crore in Q3',s:'Net interest margin expands 15bps on improved credit mix',t:'1h ago',up:true},{h:'Home loan disbursals hit all-time high Rs 68,000 crore',s:'Affordable housing demand surges in metro cities',t:'5h ago',up:true},{h:'Government may dilute 5% stake via OFS',s:'Potential supply overhang could weigh on near-term price',t:'1d ago',up:false}],
  TATAMOTORS: [{h:'JLR profits triple on strong Range Rover demand',s:'Premium EV lineup drives margin expansion to 8.5%',t:'1h ago',up:true},{h:'Nexon EV crosses 1 lakh cumulative sales',s:'62% market share in Indian EV segment maintained',t:'4h ago',up:true},{h:'UK pension liability fully resolved',s:'Balance sheet overhang removed, re-rating expected',t:'1d ago',up:true}],
  BAJFINANCE: [{h:'AUM crosses Rs 3.5 lakh crore mark',s:'Consumer and SME lending post 28% growth',t:'2h ago',up:true},{h:'Credit cost guidance raised to 1.75–1.85% for FY25',s:'Higher provisions for unsecured loans pressure margins',t:'8h ago',up:false},{h:'New digital lending app launched',s:'Fintech push to drive Tier 3 customer acquisition',t:'1d ago',up:true}],
  ADANIENT:   [{h:'Wins Rs 12,500 crore airport expansion bid',s:'Navi Mumbai airport construction to begin Q1 FY25',t:'1h ago',up:true},{h:'Adani Green adds 2GW capacity, fastest in Asia',s:'Renewable capacity now at 10.9GW, target 50GW by 2030',t:'5h ago',up:true},{h:'FPO of Rs 20,000 crore planned for H2 FY25',s:'Capital raise to fund infrastructure expansion',t:'2d ago',up:true}]
};
Object.keys(STOCKS).forEach(function(sym) {
  if (!STOCK_NEWS[sym]) {
    var s = STOCKS[sym];
    STOCK_NEWS[sym] = [
      {h:s.name+' Q3 results beat estimates by 6%',s:'Revenue and margins improve on domestic demand',t:'3h ago',up:true},
      {h:'Institutional investors raise stake in '+sym,s:'FII and DII combined holding hits 52-week high',t:'1d ago',up:true},
      {h:sym+' management guides 12–15% growth for FY25',s:s.sector+' sector tailwinds support positive outlook',t:'2d ago',up:true}
    ];
  }
});

function getBuySignal(sym) {
  var s = STOCKS[sym]; if (!s) return null;
  var news = STOCK_NEWS[sym]||[]; var bull = news.filter(function(n){return n.up;}).length; var bear = news.length - bull;
  var score = (bull*20) + (s.price < s.high52*0.85?15:0) + (s.pe<35?20:0) + (s.chg>0?15:0) - (bear*10);
  score = Math.max(0, Math.min(100, score));
  var sig = score>=60?'STRONG BUY':score>=40?'BUY':score>=20?'HOLD':'CAUTION';
  return { signal:sig, score:score, bull:bull, bear:bear };
}

// Price simulation
setInterval(function() {
  Object.values(STOCKS).forEach(function(s) {
    s.price = Math.max(s.price*(1+(Math.random()-0.495)*0.003),1);
    s.price = Math.round(s.price*100)/100;
    s.chg   = Math.round((s.price-s.prev)/s.prev*10000)/100;
  });
},5000);

// ─── Helpers ──────────────────────────────────────────────────────────────────
function hp(p) { return crypto.createHash('sha256').update(p+JWT_SECRET).digest('hex'); }
function b64u(s) { return Buffer.from(s).toString('base64').replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_'); }
function signJWT(payload) {
  var h=b64u(JSON.stringify({alg:'HS256',typ:'JWT'}));
  var b=b64u(JSON.stringify(Object.assign({},payload,{exp:Math.floor(Date.now()/1000)+432000})));
  var sig=crypto.createHmac('sha256',JWT_SECRET).update(h+'.'+b).digest('base64').replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  return h+'.'+b+'.'+sig;
}
function verifyJWT(token) {
  try {
    var p=token.split('.'); if(p.length!==3)return null;
    var e=crypto.createHmac('sha256',JWT_SECRET).update(p[0]+'.'+p[1]).digest('base64').replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
    if(p[2]!==e)return null;
    var pl=JSON.parse(Buffer.from(p[1],'base64').toString());
    return pl.exp>Date.now()/1000?pl:null;
  }catch(e){return null;}
}
function getUser(req) {
  var a=req.headers['authorization']||''; if(!a.startsWith('Bearer '))return null;
  var p=verifyJWT(a.slice(7)); if(!p)return null;
  return DB.users.find(function(u){return u.id===p.userId;})||null;
}
function readBody(req) {
  return new Promise(function(res){var d='';req.on('data',function(c){d+=c;});req.on('end',function(){try{res(JSON.parse(d||'{}'));}catch(e){res({});}});});
}
function send(res,st,data) {
  var b=JSON.stringify(data);
  res.writeHead(st,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS'});
  res.end(b);
}
function genOTP() { return String(Math.floor(100000+Math.random()*900000)); }
function stk(s) { return Object.assign({},s,{currentPrice:s.price,changePercent:s.chg,previousClose:s.prev,weekHigh52:s.high52,weekLow52:s.low52,peRatio:s.pe,lastUpdated:new Date().toISOString()}); }
function genHistory(sym) {
  var s=STOCKS[sym]; if(!s)return[];
  var price=s.price*0.88; var h=[];
  var now=new Date();
  for(var i=120;i>=0;i--){
    var d=new Date(now); d.setDate(d.getDate()-i);
    if(d.getDay()===0||d.getDay()===6)continue; // skip weekends
    var vol=s.price*(0.005+Math.random()*0.015);
    var open=price;
    price+=((Math.random()-0.48)*price*0.014);
    price=Math.max(price,10);
    var close=price;
    var high=Math.max(open,close)*(1+Math.random()*0.008);
    var low=Math.min(open,close)*(1-Math.random()*0.008);
    h.push({date:d.toISOString().slice(0,10),open:Math.round(open*100)/100,high:Math.round(high*100)/100,low:Math.round(low*100)/100,close:Math.round(close*100)/100,volume:Math.floor(s.vol*(0.5+Math.random()))});
  }
  return h;
}

// ─── Email via Resend API ─────────────────────────────────────────────────────
function sendOTPEmail(email, name, otp) {
  return new Promise(function(resolve) {
    var effectiveKey = (global.__RESEND_KEY_OVERRIDE__||'') || RESEND_KEY;
    if (!effectiveKey) {
      // Log to console — user must configure RESEND_API_KEY
      console.log('\n📧  OTP for '+email+': '+otp+'  (set RESEND_API_KEY to send real emails)\n');
      resolve({ ok: true, console: true });
      return;
    }
    var html = '<!DOCTYPE html><html><body style="font-family:Inter,sans-serif;background:#0a0e1a;margin:0;padding:32px;">'
      +'<div style="max-width:480px;margin:0 auto;background:#1a2235;border:1px solid #1e2d4a;border-radius:16px;padding:40px;">'
      +'<div style="font-size:2rem;text-align:center;margin-bottom:16px">📈</div>'
      +'<h2 style="color:#f1f5f9;text-align:center;margin:0 0 8px">Verify your email</h2>'
      +'<p style="color:#94a3b8;text-align:center;margin:0 0 32px">Hi '+name+', use this OTP to complete sign up</p>'
      +'<div style="background:#111827;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px;">'
      +'<div style="font-size:2.5rem;font-weight:800;letter-spacing:12px;color:#3b82f6;font-family:monospace">'+otp+'</div>'
      +'<p style="color:#64748b;font-size:.8rem;margin:12px 0 0">Valid for 10 minutes</p>'
      +'</div>'
      +'<p style="color:#64748b;font-size:.78rem;text-align:center">If you did not request this, please ignore this email.</p>'
      +'</div></body></html>';
    var body = JSON.stringify({ from:'StockAI <onboarding@resend.dev>', to:[email], subject:'Your StockAI verification code: '+otp, html:html });
    var opts = { hostname:'api.resend.com', port:443, path:'/emails', method:'POST', headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'Authorization':'Bearer '+effectiveKey} };
    var data='';
    var req=https.request(opts,function(r){r.on('data',function(c){data+=c;});r.on('end',function(){var j={}; try{j=JSON.parse(data);}catch(e){} resolve({ok:r.statusCode<300,id:j.id,err:j.message||j.statusCode});});});
    req.on('error',function(e){resolve({ok:false,err:e.message});});
    req.write(body); req.end();
  });
}

// ─── Claude AI ────────────────────────────────────────────────────────────────
var AI_SYS='You are an expert Indian stock market analyst with deep knowledge of NSE, BSE, SEBI, Nifty 50, Sensex, RBI policies, and the Indian economy. Use Rs for prices. Be concise and structured. Always include a brief risk disclaimer at the end.';
function callClaude(system,userMsg,history){
  return new Promise(function(resolve){
    if(!CLAUDE_KEY){resolve('API_KEY_NOT_SET');return;}
    var msgs=(history||[]).concat([{role:'user',content:userMsg}]);
    var body=JSON.stringify({model:CLAUDE_MODEL,max_tokens:1024,system:system,messages:msgs});
    var opts={hostname:'api.anthropic.com',port:443,path:'/v1/messages',method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'x-api-key':CLAUDE_KEY,'anthropic-version':'2023-06-01'}};
    var data='';
    var req=https.request(opts,function(r){r.on('data',function(c){data+=c;});r.on('end',function(){try{var j=JSON.parse(data);resolve(j.error?'AI Error: '+j.error.message:(j.content&&j.content[0]?j.content[0].text:'No response.'));}catch(e){resolve('Parse error.');}});});
    req.on('error',function(e){resolve('Network error: '+e.message);});
    req.write(body); req.end();
  });
}

// ─── Google OAuth helpers ─────────────────────────────────────────────────────
function httpsGet(url) {
  return new Promise(function(resolve,reject){
    https.get(url,{headers:{'User-Agent':'StockAI/1.0'}},function(r){var d='';r.on('data',function(c){d+=c;});r.on('end',function(){try{resolve(JSON.parse(d));}catch(e){resolve({});}});}).on('error',reject);
  });
}
function httpsPost(hostname,path,body,headers){
  return new Promise(function(resolve,reject){
    var b=typeof body==='string'?body:new URLSearchParams(body).toString();
    var opts={hostname:hostname,port:443,path:path,method:'POST',headers:Object.assign({'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(b)},headers||{})};
    var data='';
    var req=https.request(opts,function(r){r.on('data',function(c){data+=c;});r.on('end',function(){try{resolve(JSON.parse(data));}catch(e){resolve({});}});});
    req.on('error',reject); req.write(b); req.end();
  });
}

function findOrCreateUser(email, name, provider) {
  var user = DB.users.find(function(u){return u.email===email;});
  if (!user) {
    user = { id:DB.nextId++, name:name||email.split('@')[0], email:email, password:null, role:'USER', provider:provider, verified:true, joinedAt:new Date().toISOString() };
    DB.users.push(user);
    DB.portfolios.push({id:user.id,userId:user.id,balance:100000,holdingsValue:0,totalPnl:0,totalValue:100000});
    saveDB();
  }
  return user;
}

// ─── Router ───────────────────────────────────────────────────────────────────
async function handleRequest(req, res) {
  var rawUrl=req.url; var url=rawUrl.split('?')[0];
  var qs={}; if(rawUrl.includes('?')){rawUrl.split('?')[1].split('&').forEach(function(p){var kv=p.split('=');if(kv[0])qs[decodeURIComponent(kv[0])]=decodeURIComponent(kv[1]||'');});}
  var method=req.method;
  if(method==='OPTIONS'){send(res,204,{});return;}

  // Serve frontend
  if(url==='/'||url==='/index.html'){
    var f=path.join(__dirname,'www','index.html');
    if(fs.existsSync(f)){res.writeHead(200,{'Content-Type':'text/html'});res.end(fs.readFileSync(f,'utf8'));}
    else{res.writeHead(404);res.end('index.html not found');}
    return;
  }

  // ── AUTH: Email OTP ────────────────────────────────────────────────────────
  if(url==='/api/auth/send-otp'&&method==='POST'){
    var body=await readBody(req);
    if(!body.name||!body.email||!body.password)return send(res,400,{message:'Name, email and password required'});
    if(body.password.length<8)return send(res,400,{message:'Password must be at least 8 characters'});
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email))return send(res,400,{message:'Invalid email address'});
    if(DB.users.find(function(u){return u.email===body.email;}))return send(res,409,{message:'This email is already registered'});
    var otp=genOTP();
    DB.otpStore[body.email]={otp:otp,expiresAt:Date.now()+600000,name:body.name,password:body.password};
    var result=await sendOTPEmail(body.email,body.name,otp);
    if(!result.ok&&!result.console){
      delete DB.otpStore[body.email];
      return send(res,500,{message:'Failed to send OTP email. Check RESEND_API_KEY.'});
    }
    var resp={message:'Verification code sent to '+body.email};
    if(result.console) resp._devOtp=otp; // only included if no real email sent
    return send(res,200,resp);
  }

  if(url==='/api/auth/verify-otp'&&method==='POST'){
    var body=await readBody(req);
    if(!body.email||!body.otp)return send(res,400,{message:'Email and OTP required'});
    var stored=DB.otpStore[body.email];
    if(!stored)return send(res,400,{message:'No verification code found. Please request a new one'});
    if(Date.now()>stored.expiresAt){delete DB.otpStore[body.email];return send(res,400,{message:'Code expired. Please request a new one'});}
    if(stored.otp!==body.otp.toString().trim())return send(res,400,{message:'Incorrect verification code'});
    delete DB.otpStore[body.email];
    var u={id:DB.nextId++,name:stored.name,email:body.email,password:hp(stored.password),role:'USER',provider:'email',verified:true};
    u.joinedAt = new Date().toISOString();
    DB.users.push(u);
    DB.portfolios.push({id:u.id,userId:u.id,balance:100000,holdingsValue:0,totalPnl:0,totalValue:100000});
    saveDB();
    return send(res,201,{accessToken:signJWT({userId:u.id,email:u.email,role:'USER'}),tokenType:'Bearer',expiresIn:432000000,userId:u.id,name:u.name,email:u.email,role:'USER'});
  }

  if(url==='/api/auth/resend-otp'&&method==='POST'){
    var body=await readBody(req);
    var stored=DB.otpStore[body.email];
    if(!stored)return send(res,400,{message:'Session expired. Please restart registration'});
    var otp=genOTP(); stored.otp=otp; stored.expiresAt=Date.now()+600000;
    var result=await sendOTPEmail(body.email,stored.name,otp);
    var resp={message:'New code sent to '+body.email};
    if(result.console)resp._devOtp=otp;
    return send(res,200,resp);
  }

  if(url==='/api/auth/login'&&method==='POST'){
    var body=await readBody(req);
    var u=DB.users.find(function(u){return u.email===body.email&&u.password===hp(body.password);});
    if(!u)return send(res,401,{message:'Invalid email or password'});
    return send(res,200,{accessToken:signJWT({userId:u.id,email:u.email,role:u.role}),tokenType:'Bearer',expiresIn:432000000,userId:u.id,name:u.name,email:u.email,role:u.role});
  }

  // ── Google OAuth ───────────────────────────────────────────────────────────
  if(url==='/api/auth/google'){
    if(!G_CLIENT_ID)return send(res,503,{message:'Google OAuth not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.'});
    var state=crypto.randomBytes(16).toString('hex');
    DB.oauthState[state]={createdAt:Date.now()};
    var params=new URLSearchParams({client_id:G_CLIENT_ID,redirect_uri:BASE_URL+'/api/auth/google/callback',response_type:'code',scope:'openid email profile',state:state,prompt:'select_account'});
    res.writeHead(302,{Location:'https://accounts.google.com/o/oauth2/v2/auth?'+params.toString()});
    res.end();
    return;
  }
  if(url==='/api/auth/google/callback'){
    var code=qs.code; var state=qs.state;
    if(!code||!state||!DB.oauthState[state]){
      res.writeHead(302,{Location:'/?error=oauth_failed'});res.end();return;
    }
    delete DB.oauthState[state];
    try{
      var tokens=await httpsPost('oauth2.googleapis.com','/token',{code:code,client_id:G_CLIENT_ID,client_secret:G_CLIENT_SEC,redirect_uri:BASE_URL+'/api/auth/google/callback',grant_type:'authorization_code'});
      if(!tokens.access_token){res.writeHead(302,{Location:'/?error=token_failed'});res.end();return;}
      var profile=await httpsGet('https://www.googleapis.com/oauth2/v3/userinfo?access_token='+tokens.access_token);
      if(!profile.email){res.writeHead(302,{Location:'/?error=profile_failed'});res.end();return;}
      var u=findOrCreateUser(profile.email,profile.name,'google');
      var jwt=signJWT({userId:u.id,email:u.email,role:u.role});
      var userData=encodeURIComponent(JSON.stringify({accessToken:jwt,userId:u.id,name:u.name,email:u.email,role:u.role}));
      res.writeHead(302,{Location:'/?oauth='+userData});
      res.end();
    }catch(e){console.error('OAuth error:',e.message);res.writeHead(302,{Location:'/?error='+encodeURIComponent(e.message)});res.end();}
    return;
  }

  // ── Stocks ─────────────────────────────────────────────────────────────────
  if(url==='/api/stocks/market/gainers')return send(res,200,Object.values(STOCKS).sort(function(a,b){return b.chg-a.chg;}).slice(0,10).map(stk));
  if(url==='/api/stocks/market/losers') return send(res,200,Object.values(STOCKS).sort(function(a,b){return a.chg-b.chg;}).slice(0,10).map(stk));
  if(url==='/api/stocks/search'){
    var q=(qs.query||'').toLowerCase().trim();
    var res2=q?Object.values(STOCKS).filter(function(s){return s.symbol.toLowerCase().includes(q)||s.name.toLowerCase().includes(q)||s.sector.toLowerCase().includes(q);}).map(stk):[];
    return send(res,200,{content:res2,totalElements:res2.length});
  }
  if(url==='/api/stocks/buy-signals'){
    var picks=Object.values(STOCKS).map(function(s){var sig=getBuySignal(s.symbol);return Object.assign({},stk(s),{signal:sig,news:(STOCK_NEWS[s.symbol]||[]).slice(0,2)});})
      .filter(function(s){return s.signal&&(s.signal.signal==='STRONG BUY'||s.signal.signal==='BUY');}).sort(function(a,b){return b.signal.score-a.signal.score;}).slice(0,8);
    return send(res,200,picks);
  }
  var hm=url.match(/^\/api\/stocks\/([A-Z0-9]+)\/history$/); if(hm)return send(res,200,genHistory(hm[1]));
  var nm=url.match(/^\/api\/stocks\/([A-Z0-9]+)\/news$/);
  if(nm){var sym=nm[1].toUpperCase();return send(res,200,{symbol:sym,news:STOCK_NEWS[sym]||[],signal:getBuySignal(sym)});}
  var sm=url.match(/^\/api\/stocks\/([A-Z0-9]+)$/);
  if(sm&&method==='GET'){var s=STOCKS[sm[1].toUpperCase()];if(!s)return send(res,404,{message:'Stock not found'});return send(res,200,stk(s));}

  // ── Watchlist ──────────────────────────────────────────────────────────────
  if(url==='/api/watchlist'&&method==='GET'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    return send(res,200,DB.watchlists.filter(function(w){return w.userId===u.id;}).map(function(w){var s=STOCKS[w.symbol]||{};return{id:w.id,addedAt:w.addedAt,symbol:w.symbol,stock:stk(s)};}));
  }
  var wm=url.match(/^\/api\/watchlist\/([A-Z0-9]+)$/);
  if(wm){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});var sym=wm[1].toUpperCase();
    if(method==='POST'){
      if(DB.watchlists.find(function(w){return w.userId===u.id&&w.symbol===sym;}))return send(res,409,{message:sym+' already in watchlist'});
      if(!STOCKS[sym])return send(res,404,{message:'Stock not found'});
      var e={id:Date.now(),userId:u.id,symbol:sym,addedAt:new Date().toISOString()};
      DB.watchlists.push(e);saveDB();return send(res,201,Object.assign({},e,{stock:STOCKS[sym]}));
    }
    if(method==='DELETE'){DB.watchlists=DB.watchlists.filter(function(w){return!(w.userId===u.id&&w.symbol===sym);});saveDB();return send(res,200,{message:'Removed'});}
  }

  // ── Portfolio ──────────────────────────────────────────────────────────────
  if(url==='/api/portfolio'&&method==='GET'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    var pf=DB.portfolios.find(function(p){return p.userId===u.id;});if(!pf)return send(res,404,{message:'Portfolio not found'});
    var txns=DB.transactions.filter(function(t){return t.portfolioId===pf.id;});
    var map={};
    txns.forEach(function(t){if(!map[t.s])map[t.s]={qty:0,inv:0,n:0};if(t.type==='BUY'){map[t.s].qty+=t.q;map[t.s].inv+=t.a;map[t.s].n+=t.q;}if(t.type==='SELL')map[t.s].qty-=t.q;});
    var holdings=Object.keys(map).filter(function(s){return map[s].qty>0;}).map(function(sym){
      var v=map[sym];var sk=STOCKS[sym]||{};var avg=v.n>0?v.inv/v.n:0;var cv=(sk.price||0)*v.qty;var inv=avg*v.qty;
      return{symbol:sym,name:sk.name||sym,quantity:v.qty,avgBuyPrice:Math.round(avg*100)/100,currentPrice:sk.price||0,currentValue:Math.round(cv*100)/100,investedAmount:Math.round(inv*100)/100,pnl:Math.round((cv-inv)*100)/100,pnlPercent:inv>0?Math.round((cv-inv)/inv*10000)/100:0};
    });
    var hv=holdings.reduce(function(a,h){return a+h.currentValue;},0);
    pf.holdingsValue=Math.round(hv*100)/100;pf.totalValue=Math.round((pf.balance+hv)*100)/100;pf.totalPnl=Math.round((pf.totalValue-100000)*100)/100;
    var recent=txns.slice().sort(function(a,b){return b.id-a.id;}).slice(0,10).map(function(t){return{...t,stock:{symbol:t.s,name:(STOCKS[t.s]||{}).name||t.s}};});
    return send(res,200,{portfolioId:pf.id,balance:pf.balance,holdingsValue:pf.holdingsValue,totalValue:pf.totalValue,totalPnl:pf.totalPnl,pnlPercent:Math.round(pf.totalPnl/100000*10000)/100,holdings:holdings,recentTransactions:recent});
  }
  if(url==='/api/portfolio/trade'&&method==='POST'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    var body=await readBody(req);var sym=(body.symbol||'').toUpperCase();var sk=STOCKS[sym];
    if(!sk)return send(res,404,{message:'Stock not found'});
    if(!body.quantity||body.quantity<1)return send(res,400,{message:'Quantity must be at least 1'});
    var pf=DB.portfolios.find(function(p){return p.userId===u.id;});if(!pf)return send(res,404,{message:'Portfolio not found'});
    var total=Math.round(sk.price*body.quantity*100)/100;
    if(body.type==='BUY'){
      if(pf.balance<total)return send(res,400,{message:'Insufficient balance. Available: Rs '+pf.balance.toFixed(2)+', Required: Rs '+total.toFixed(2)});
      pf.balance=Math.round((pf.balance-total)*100)/100;
      // Persist balance change immediately
    }else if(body.type==='SELL'){
      var held=DB.transactions.filter(function(t){return t.portfolioId===pf.id&&t.s===sym;}).reduce(function(a,t){return a+(t.type==='BUY'?t.q:-t.q);},0);
      if(held<body.quantity)return send(res,400,{message:'Cannot sell '+body.quantity+'. You hold '+held+' shares of '+sym});
      pf.balance=Math.round((pf.balance+total)*100)/100;
      // Persist balance change immediately
    }else return send(res,400,{message:'Type must be BUY or SELL'});
    var txn={id:DB.nextId++,portfolioId:pf.id,s:sym,type:body.type,q:body.quantity,price:sk.price,a:total,transactionDate:new Date().toISOString()};
    DB.transactions.push(txn);
    saveDB();
    return send(res,200,{...txn,stock:{symbol:sk.symbol,name:sk.name},quantity:txn.q,totalAmount:txn.a,stockSymbol:sym});
  }

  // ── AI ──────────────────────────────────────────────────────────────────────
  if(url==='/api/ai/analyze-stock'&&method==='POST'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    var body=await readBody(req);var sym=(body.symbol||'').toUpperCase();var sk=STOCKS[sym]||{};
    var prompt='Analyze this NSE stock and provide a structured recommendation:\nSymbol: '+sym+' ('+( sk.name||sym)+')\nSector: '+(sk.sector||'N/A')+'\nCurrent: Rs '+(sk.price||0)+' | Change: '+(sk.chg||0)+'%\n52W High: Rs '+(sk.high52||0)+' | Low: Rs '+(sk.low52||0)+'\nP/E: '+(sk.pe||0)+' | EPS: Rs '+(sk.eps||0)+'\n'+(body.additionalContext?'Context: '+body.additionalContext:'')+'\n\nProvide:\n1. Market Analysis\n2. Recommendation (BUY/SELL/HOLD)\n3. Target Prices (3M and 12M in Rs)\n4. Key Risk Factors\n5. Risk Level (LOW/MEDIUM/HIGH)';
    var analysis=await callClaude(AI_SYS,prompt,[]);
    var rec='HOLD';var up=analysis.toUpperCase();
    if(up.includes('RECOMMENDATION: BUY')||up.includes('**BUY**')||up.includes('\nBUY\n'))rec='BUY';
    else if(up.includes('RECOMMENDATION: SELL')||up.includes('**SELL**'))rec='SELL';
    return send(res,200,{analysis:analysis,recommendation:rec,riskLevel:'MEDIUM',disclaimer:'For educational purposes only. Not financial advice. Consult a SEBI-registered advisor before investing.',generatedAt:new Date().toISOString()});
  }
  if(url==='/api/ai/suggest-portfolio'&&method==='POST'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    var body=await readBody(req);
    var p='Create a diversified Indian portfolio:\n- Amount: Rs '+(body.amount||50000)+'\n- Risk: '+(body.riskLevel||'MEDIUM')+'\n- Sectors: '+(body.sectors||'All')+'\nSuggest 5–7 NSE stocks with allocation %, Rs amount, and rationale. Include index fund and SIP guidance.';
    var analysis=await callClaude(AI_SYS,p,[]);
    return send(res,200,{analysis:analysis,recommendation:'DIVERSIFY',disclaimer:'For educational purposes only. Not financial advice.',generatedAt:new Date().toISOString()});
  }
  if(url==='/api/ai/chat'&&method==='POST'){
    var u=getUser(req);if(!u)return send(res,401,{message:'Unauthorized'});
    var body=await readBody(req);
    var hist=(body.history||[]).slice(-6).map(function(h){return{role:h.role==='ai'?'assistant':'user',content:h.content};});
    var reply=await callClaude(AI_SYS,(body.message||'')+'\n\n(Context: Indian markets NSE/BSE)',hist);
    return send(res,200,{reply:reply,timestamp:new Date().toISOString()});
  }

  // ── Settings ───────────────────────────────────────────────────────────────
  // Runtime Resend key setter
  if(url==='/api/settings/resend-key'&&method==='POST'){
    var body=await readBody(req);
    if(!body.apiKey||!body.apiKey.startsWith('re_'))return send(res,400,{message:'Invalid Resend key. Must start with re_'});
    // Patch the module-level variable
    global.__RESEND_KEY_OVERRIDE__=body.apiKey.trim();
    console.log('[Settings] Resend API key updated at runtime');
    return send(res,200,{success:true,message:'Email OTP is now active. Real verification codes will be sent.',preview:body.apiKey.slice(0,8)+'...'});
  }
  if(url==='/api/settings/resend-key'&&method==='DELETE'){
    global.__RESEND_KEY_OVERRIDE__='';
    return send(res,200,{success:true,message:'Resend key cleared.'});
  }
  if(url==='/api/settings/ai-key'&&method==='GET')return send(res,200,{configured:!!CLAUDE_KEY,keyPreview:CLAUDE_KEY?CLAUDE_KEY.slice(0,14)+'...':''});
  if(url==='/api/settings/ai-key'&&method==='POST'){
    var body=await readBody(req);if(!body.apiKey||!body.apiKey.startsWith('sk-ant-'))return send(res,400,{message:'Invalid key. Must start with sk-ant-'});
    CLAUDE_KEY=body.apiKey.trim();console.log('[Settings] Claude API key updated');
    return send(res,200,{success:true,message:'Claude AI connected!',keyPreview:CLAUDE_KEY.slice(0,14)+'...'});
  }
  if(url==='/api/settings/ai-key'&&method==='DELETE'){CLAUDE_KEY='';return send(res,200,{success:true,message:'Key cleared.'});}
  if(url==='/api/settings/status')return send(res,200,{resend:!!(global.__RESEND_KEY_OVERRIDE__||RESEND_KEY),google:!!G_CLIENT_ID,claude:!!CLAUDE_KEY});


  // ── ADMIN PANEL ────────────────────────────────────────────────────────────
  if (url === '/admin' || url === '/admin/') {
    var aPath = require('path').join(__dirname, 'www', 'admin.html');
    if (require('fs').existsSync(aPath)) {
      res.writeHead(200, {'Content-Type':'text/html'});
      res.end(require('fs').readFileSync(aPath,'utf8'));
    } else {
      res.writeHead(404); res.end('admin.html not found');
    }
    return;
  }

  // Admin: verify secret key → return admin JWT
  if (url === '/api/admin/login' && method === 'POST') {
    var body = await readBody(req);
    if (!body.secret || body.secret !== ADMIN_SECRET)
      return send(res, 401, {message:'Invalid admin secret key'});
    var adminToken = signJWT({adminRole:'SUPERADMIN', exp: Math.floor(Date.now()/1000)+43200});
    return send(res, 200, {token: adminToken, message:'Admin access granted'});
  }

  // Admin middleware check
  function isAdmin(req) {
    var a = req.headers['authorization']||'';
    if (!a.startsWith('Bearer ')) return false;
    var p = verifyJWT(a.slice(7));
    return p && p.adminRole === 'SUPERADMIN';
  }

  // Admin: overview stats
  if (url === '/api/admin/stats' && method === 'GET') {
    if (!isAdmin(req)) return send(res,401,{message:'Admin access required'});
    var now = Date.now();
    var dayMs = 86400000;
    var today   = DB.users.filter(function(u){return u.joinedAt && (now-new Date(u.joinedAt).getTime())<dayMs;}).length;
    var week    = DB.users.filter(function(u){return u.joinedAt && (now-new Date(u.joinedAt).getTime())<7*dayMs;}).length;
    var month   = DB.users.filter(function(u){return u.joinedAt && (now-new Date(u.joinedAt).getTime())<30*dayMs;}).length;
    var googleU = DB.users.filter(function(u){return u.provider==='google';}).length;
    var emailU  = DB.users.filter(function(u){return !u.provider||u.provider==='email';}).length;
    // Portfolio totals
    var totalTrades= DB.transactions.length;
    var totalBuys  = DB.transactions.filter(function(t){return t.type==='BUY';}).length;
    var totalSells = DB.transactions.filter(function(t){return t.type==='SELL';}).length;
    var totalWL    = DB.watchlists.length;
    // Active users (have ≥1 transaction)
    var activeIds  = [...new Set(DB.transactions.map(function(t){return t.portfolioId;}))];
    // Most traded stocks
    var stockCount = {};
    DB.transactions.forEach(function(t){ stockCount[t.s]=(stockCount[t.s]||0)+1; });
    var topStocks  = Object.entries(stockCount).sort(function(a,b){return b[1]-a[1];}).slice(0,5);
    // Registrations per day (last 14 days)
    var regByDay = {};
    for(var i=13;i>=0;i--){var d=new Date(now-i*dayMs);var k=d.toISOString().slice(0,10);regByDay[k]=0;}
    DB.users.forEach(function(u){
      if(!u.joinedAt)return;
      var k=new Date(u.joinedAt).toISOString().slice(0,10);
      if(regByDay.hasOwnProperty(k))regByDay[k]++;
    });
    return send(res,200,{
      totalUsers:DB.users.length, today:today, week:week, month:month,
      googleUsers:googleU, emailUsers:emailU,
      totalTrades:totalTrades, totalBuys:totalBuys, totalSells:totalSells,
      totalWatchlistItems:totalWL, activeUsers:activeIds.length,
      topStocks:topStocks,
      regByDay:regByDay
    });
  }

  // Admin: all users list with portfolio
  if (url === '/api/admin/users' && method === 'GET') {
    if (!isAdmin(req)) return send(res,401,{message:'Admin access required'});
    var users = DB.users.map(function(u){
      var pf  = DB.portfolios.find(function(p){return p.userId===u.id;}) || {};
      var txns= DB.transactions.filter(function(t){return t.portfolioId===pf.id;});
      var wl  = DB.watchlists.filter(function(w){return w.userId===u.id;});
      // recalc live portfolio
      var map={};
      txns.forEach(function(t){
        if(!map[t.s])map[t.s]={qty:0,inv:0,n:0};
        if(t.type==='BUY'){map[t.s].qty+=t.q;map[t.s].inv+=t.a;map[t.s].n+=t.q;}
        if(t.type==='SELL')map[t.s].qty-=t.q;
      });
      var holdings=Object.keys(map).filter(function(s){return map[s].qty>0;}).map(function(sym){
        var v=map[sym];var sk=STOCKS[sym]||{};var avg=v.n>0?v.inv/v.n:0;
        var cv=(sk.price||0)*v.qty;
        return{symbol:sym,qty:v.qty,avgBuy:Math.round(avg*100)/100,cmp:sk.price||0,value:Math.round(cv*100)/100,pnl:Math.round((cv-avg*v.qty)*100)/100};
      });
      var hv=holdings.reduce(function(a,h){return a+h.value;},0);
      var tv=(pf.balance||100000)+hv;
      var pnl=tv-100000;
      return {
        id:u.id, name:u.name, email:u.email, role:u.role||'USER',
        provider:u.provider||'email', joinedAt:u.joinedAt||null,
        portfolio:{ balance:Math.round((pf.balance||100000)*100)/100, holdingsValue:Math.round(hv*100)/100,
          totalValue:Math.round(tv*100)/100, pnl:Math.round(pnl*100)/100,
          pnlPct:Math.round(pnl/100000*10000)/100, holdings:holdings,
          trades:txns.length },
        watchlistCount:wl.length
      };
    });
    return send(res,200,users);
  }

  // Admin: single user detail
  if (url.match(/^\/api\/admin\/users\/(\d+)$/) && method === 'GET') {
    if (!isAdmin(req)) return send(res,401,{message:'Admin access required'});
    var uid = parseInt(url.split('/').pop());
    var u   = DB.users.find(function(u){return u.id===uid;});
    if (!u) return send(res,404,{message:'User not found'});
    var pf  = DB.portfolios.find(function(p){return p.userId===uid;})||{};
    var txns= DB.transactions.filter(function(t){return t.portfolioId===pf.id;});
    return send(res,200,{user:u, portfolio:pf, transactions:txns.slice(-20).reverse()});
  }

    // Token validation endpoint — used by frontend on page load
  if(url==='/api/auth/validate'&&method==='GET'){
    var u=getUser(req);
    if(!u)return send(res,401,{message:'Token invalid or expired'});
    return send(res,200,{valid:true,userId:u.id,name:u.name,email:u.email,role:u.role});
  }

    send(res,404,{message:'Not found: '+method+' '+url});
}

http.createServer(function(req,res){handleRequest(req,res).catch(function(e){console.error('[ERROR]',e.message);send(res,500,{message:'Internal error: '+e.message});});}).listen(PORT,function(){
  console.log('\n╔═══════════════════════════════════════════════════╗');
  console.log('║         StockAI  —  Indian Market Platform        ║');
  console.log('╠═══════════════════════════════════════════════════╣');
  console.log('║  ▶  http://localhost:'+PORT+'                           ║');
  console.log('║                                                   ║');
  console.log('║  Claude AI:  '+(CLAUDE_KEY?'✓ Connected              ':'✗ Set CLAUDE_API_KEY         ')+'║');
  console.log('║  Email OTP:  '+(RESEND_KEY?'✓ Resend connected        ':'✗ Set RESEND_API_KEY (free)  ')+'║');
  console.log('║  Google Auth:'+(G_CLIENT_ID?'✓ Configured             ':'✗ Set GOOGLE_CLIENT_ID       ')+'║');
  console.log('╚═══════════════════════════════════════════════════╝\n');
});
