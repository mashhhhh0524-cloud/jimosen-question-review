const http=require('http'),fs=require('fs'),path=require('path');
const root=process.argv[2], port=+process.argv[3], cloud=process.argv[4]==='cloud';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  if(u.pathname==='/api/config'){ if(!cloud){res.statusCode=404;return res.end('nf');}
    process.env.SUPABASE_URL='https://test.supabase.co';process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_test';
    delete require.cache[require.resolve(path.join(root,'api/config.js'))];return require(path.join(root,'api/config.js'))(req,res);}
  let f=path.join(root,u.pathname==='/'?'index.html':u.pathname);
  if(!f.startsWith(root)||!fs.existsSync(f)){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',types[path.extname(f)]||'application/octet-stream');fs.createReadStream(f).pipe(res);
}).listen(port);
