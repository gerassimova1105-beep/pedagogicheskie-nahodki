"use strict";
const el = id => document.getElementById(id);
const stage = el("stage"), scene = el("scene"), preview = el("preview");
const camera = el("camera"), photoInput = el("photo");
const status = el("status"), selector = el("character");
const stageCtx = stage.getContext("2d"), previewCtx = preview.getContext("2d");
stage.width=1920;
stage.height=1080;
stageCtx.setTransform(2,0,0,2,0,0);
stageCtx.imageSmoothingQuality="high";
preview.width=600;
preview.height=500;
previewCtx.setTransform(2,0,0,2,0,0);
previewCtx.imageSmoothingQuality="high";
const heroes = [];
const motionPreference=matchMedia("(prefers-reduced-motion: reduce)");
const limit = 24;
const localKey = "klassigra-new-year-v5";
const query = new URLSearchParams(location.hash.slice(1));
const requestedRoom = query.get("room");
const participant = query.has("room");
let scan, photoVersion=0, sceneVersion=0;
let restoringScene=false, phoneReady=false, phoneBusy=false;
let customBackground, activeBackground="village", backgroundVersion=0;
const roomTransport = {
  // A hosted adapter can implement these methods without changing photo processing or animation.
  subscribe(listener) {
    if (!["http:","https:"].includes(location.protocol)) return;
    addEventListener("storage", event => {
      if(event.key===localKey) listener(parseScene(event.newValue));
    });
  },
  publish(records) {
    try { localStorage.setItem(localKey,JSON.stringify(records)); return true; }
    catch { return false; }
  },
  load() {
    try { return parseScene(localStorage.getItem(localKey)); }
    catch { return []; }
  }
};
function parseScene(value) {
  try {
    const records=JSON.parse(value);
    return Array.isArray(records) ? records.slice(0,limit) : [];
  } catch { return []; }
}
for (const [id,character] of Object.entries(characters)) {
  selector.add(new Option(character.name,id));
}
function preparePrint() {
  const character=characters[selector.value];
  el("print-title").textContent=character.name;
  drawSheet(el("paper").getContext("2d"),character);
}
el("print").onclick=()=>{preparePrint();window.print();};

function sourceImage(image) {
  const width=image.naturalWidth || image.width, height=image.naturalHeight || image.height;
  const scale=Math.min(1,1600/Math.max(width,height));
  const canvas=makeCanvas(Math.round(width*scale),Math.round(height*scale));
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.fillStyle="white";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return canvas;
}
function loadImage(url) {
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=reject;
    image.src=url;
  });
}
function readPhoto(file) {
  const url=URL.createObjectURL(file);
  return loadImage(url).finally(()=>URL.revokeObjectURL(url));
}
function invalidateScan() {
  scan=null;
  el("result").hidden=true;
}

async function processPhoto(canvas,version) {
  status.textContent="Распознаю рисунок…";
  let detected;
  try {detected=identifyDrawing(canvas);}
  catch {
    if(version===photoVersion)status.textContent="Рисунок не распознан. Сфотографируй весь лист с четырьмя чёрными метками при хорошем свете.";
    return;
  }
  try {
    const character=characters[detected.id];
    if(!character.bounds)await prepareArtwork(detected.id);
    if(version!==photoVersion)return;
    selector.value=detected.id;
    scan=scanSheet(canvas,detected.points,character);
    el("result").hidden=false;
    refreshScene();
    status.textContent="Распознано: "+character.name+". Проверь рисунок перед запуском на сцену.";
  }catch{
    if(version===photoVersion)status.textContent="Не удалось открыть раскраску. Попробуй ещё раз.";
  }
}

for(const input of [camera,photoInput]){
  input.onchange=async()=>{
    const file=input.files[0];
    input.value="";
    if(!file)return;
    const version=++photoVersion;
    invalidateScan();
    status.textContent="Открываю фото…";
    try {
      const image=await readPhoto(file);
      if(version===photoVersion)await processPhoto(sourceImage(image),version);
    }catch{
      if(version===photoVersion)status.textContent="Фото не открылось. Попробуй JPEG, PNG или WebP.";
    }
  };
}
selector.onchange=()=>{
  ++photoVersion;
  invalidateScan();
  status.textContent="";
  if(participant)loadPhoneArtwork();else preparePrint();
};
el("demo").onclick=()=>{
  invalidateScan();
  const version=++photoVersion;
  processPhoto(makeDemo(characters[selector.value]),version);
};
el("save").onclick=()=>{
  scan.image.toBlob(blob=>{
    if (!blob) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(blob);
    link.download="klassigra-"+selector.value+".png";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),15000);
  },"image/png");
};
function alreadyOnStage(id) {
  return false;
}
function refreshScene() {
  const duplicate=alreadyOnStage(selector.value);
  el("unique-note").hidden=!duplicate;
  el("empty").hidden=heroes.length>0;
  el("clear").disabled=!heroes.length;
  el("add").disabled=participant ? !scan || !phoneReady || phoneBusy : heroes.length>=limit || restoringScene || duplicate;
}
function sceneTexture(image) {
  let texture=image.toDataURL("image/webp",.83);
  for(const quality of [.70,.55,.40]){
    if(texture.length<=155000 || !texture.startsWith("data:image/webp"))break;
    texture=image.toDataURL("image/webp",quality);
  }
  return texture;
}

const phoneDrawingLimit = 340000;
const phoneDrawingScales = [.75, .55, .38, .25];

function scaledDrawingSize(width, height, scale) {
  return [Math.round(width * scale), Math.round(height * scale)];
}

function resizeDrawing(image, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  return canvas;
}

function encodePhoneDrawing(image) {
  const original = sceneTexture(image);
  if (original.length <= phoneDrawingLimit) return original;

  // Browsers without WebP encoding return PNG. Reduce the cutout dimensions until it fits.
  for (const scale of phoneDrawingScales) {
    const [width, height] = scaledDrawingSize(image.width, image.height, scale);
    const texture = sceneTexture(resizeDrawing(image, width, height));
    if (texture.length <= phoneDrawingLimit) return texture;
  }
  return null;
}

function restoreCutout(image, character) {
  const { width, height } = character.bounds;
  if (image.width === width && image.height === height) return maskDrawing(image, character, true);

  const matchesScale = phoneDrawingScales.some(scale => {
    const [scaledWidth, scaledHeight] = scaledDrawingSize(width, height, scale);
    return image.width === scaledWidth && image.height === scaledHeight;
  });
  if (!matchesScale) return null;
  return maskDrawing(resizeDrawing(image, width, height), character, true);
}

function persistScene() {
  return roomTransport.publish(heroes.map(hero=>hero.record));
}
el("add").onclick=()=>{
  if(participant){ if(scan && phoneReady && !phoneBusy) sendPhoneDrawing(); return; }
  if (!scan || heroes.length>=limit || restoringScene || alreadyOnStage(selector.value)) return;
  ++sceneVersion;
  const record={character:selector.value,template:characters[selector.value].template,texture:sceneTexture(scan.image),cutout:true};
  heroes.push({record,image:scan.image,danceUntil:0});
  refreshScene();
  status.textContent=persistScene() ? "Герой на сцене. Коснись его, чтобы он станцевал." :
    "Герой на сцене. В браузере не хватило места, чтобы сохранить сцену после закрытия.";
  if(matchMedia("(max-width:875px)").matches) scene.scrollIntoView({block:"center"});
};
async function restoreScene(records) {
  const version=++sceneVersion;
  restoringScene=true;
  refreshScene();
  const loaded=await Promise.all(records.map(async record=>{
    if(!Object.hasOwn(characters,record?.character)||!/^data:image\/(webp|png);base64,/.test(record?.texture || "")) return null;
    try {
      if(characters[record.character].template && record.template!==characters[record.character].template) return null;
      const image=await loadImage(record.texture);
      if(record.cutout){
        const cutout=restoreCutout(image,characters[record.character]);
        return cutout ? {record,image:cutout,danceUntil:0} : null;
      }
      if(image.width!==sheet.width || image.height!==sheet.height) return null;
      return {record,image:maskDrawing(image,characters[record.character]),danceUntil:0};
    } catch { return null; }
  }));
  if(version!==sceneVersion) return;
  restoringScene=false;
  heroes.splice(0,heroes.length,...loaded.filter(Boolean));
  refreshScene();
}
el("add").disabled=true;

el("clear").onclick=()=>{
  el("clear-dialog").returnValue="";
  el("clear-dialog").showModal();
};
el("clear-dialog").onclose=()=>{
  if(el("clear-dialog").returnValue!=="clear") return;
  ++sceneVersion;
  restoringScene=false;
  heroes.length=0;
  refreshScene();
  status.textContent=persistScene() ? "Сцена очищена." : "Сцена очищена в этой вкладке. Сохранить изменение не удалось.";
};
el("take-photo").onclick=()=>camera.click();
if(participant) document.body.classList.add("phone-mode");
function immersivePreview(open) {
  scene.classList.toggle("immersive",open);
  document.body.classList.toggle("stage-open",open);
  el("exit-stage").hidden=!open;
  (open ? el("exit-stage") : el("fullscreen")).focus();
}
el("fullscreen").onclick=async()=>{
  try {
    if(!scene.requestFullscreen) throw Error();
    await scene.requestFullscreen();
  } catch {
    immersivePreview(true);
  }
};
el("exit-stage").onclick=()=>immersivePreview(false);
document.addEventListener("keydown",event=>{
  if(event.key==="Escape" && scene.classList.contains("immersive")) immersivePreview(false);
});
const backdrops={
  village:{ image:null, colors:["#ade0fa","#fbe4ee","#d7effa"], village:true },
  forest:{ image:null, colors:["#a5def3","#daf9f8","#daf1f8"], village:false },
  tree:{ image:null, colors:["#ade0fa","#fbe4ee","#d7effa"], village:true }
};
let christmasTree;
if(!participant) {
loadImage("winter-village.png").then(image=>{
  backdrops.village.image=image;
  backdrops.tree.image=image;
}).catch(()=>{});
loadImage("winter-forest.webp").then(image=>{backdrops.forest.image=image;}).catch(()=>{});
loadImage("christmas-tree.webp").then(image=>{christmasTree=image;}).catch(()=>{});
}
el("background").onchange=()=>{
  ++backgroundVersion;
  activeBackground=el("background").value;
};
el("custom").onchange=async event=>{
  const file=event.target.files[0];
  event.target.value="";
  if(!file) return;
  const version=++backgroundVersion;
  try{
    const image=await readPhoto(file);
    if(version!==backgroundVersion) return;
    customBackground=sourceImage(image);
    activeBackground="custom";
    el("background").value="";
    status.textContent="Свой фон установлен.";
  } catch {
    if(version===backgroundVersion) status.textContent="Фон не открылся. Попробуй JPEG, PNG или WebP.";
  }
};
function cover(ctx,image) {
  const scale=Math.max(960/image.width,540/image.height);
  const width=image.width*scale,height=image.height*scale;
  ctx.drawImage(image,(960-width)/2,(540-height)/2,width,height);
}
function paintBackdrop(ctx,backdrop) {
  const [sky,horizon,snow]=backdrop.colors;
  const gradient=ctx.createLinearGradient(0,0,0,410);
  gradient.addColorStop(0,sky);gradient.addColorStop(1,horizon);
  ctx.fillStyle=gradient;ctx.fillRect(0,0,960,540);
  ctx.fillStyle="#fff6d3";ctx.beginPath();ctx.arc(720,102,42,0,Math.PI*2);ctx.fill();
  for(let i=0;i<3;i++){
    ctx.fillStyle=["#bddbed","#cfe8f6",snow][i];
    ctx.beginPath();ctx.moveTo(0,270+i*40);
    ctx.bezierCurveTo(260,115+i*67,550,406+i*18,960,223+i*37);
    ctx.lineTo(960,540);ctx.lineTo(0,540);ctx.fill();
  }
  for(let i=0;i<14;i++){
    const side=i<7 ? 0 : 705, x=side+(i%7)*37, y=330+(i%3)*13,h=48+(i*17)%64;
    ctx.fillStyle=["#429b9d","#549cb3","#6ab4b1"][i%3];
    if(backdrop.village && i%3===1) {
      ctx.fillStyle=["#d9848c","#da997b","#be85ba"][i%3];
      ctx.fillRect(x-20,y-h*.43,40,h*.43);
      ctx.fillStyle="#fbfaff";ctx.beginPath();ctx.moveTo(x-26,y-h*.4);ctx.lineTo(x,y-h*.74);ctx.lineTo(x+26,y-h*.4);ctx.fill();
      ctx.fillStyle="#fff0ac";ctx.fillRect(x-12,y-20,9,12);ctx.fillRect(x+4,y-20,9,12);
    } else {
      for(let j=0;j<3;j++){
        const peak=y-h+j*h*.2, width=h*(.19+j*.07);
        ctx.beginPath();ctx.moveTo(x,peak);ctx.lineTo(x-width,peak+h*.46);ctx.lineTo(x+width,peak+h*.46);ctx.fill();
      }
    }
  }
}
for(const item of participant ? [] : Object.values(backdrops)) {
  item.fallback=makeCanvas(960,540);
  paintBackdrop(item.fallback.getContext("2d"),item);
}
const treeCenter={x:480,y:365,height:350};
const lights=[
  [.48,.13],[.54,.22],[.40,.29],[.57,.30],[.31,.39],[.48,.40],[.65,.45],
  [.39,.49],[.55,.51],[.28,.56],[.72,.58],[.46,.62],[.61,.65],[.24,.69],
  [.76,.72],[.39,.75],[.52,.77],[.65,.81],[.22,.81],[.81,.82],[.46,.86]
];

function drawChristmasTree(ctx,time) {
  if(!christmasTree) return;
  const {x,y,height}=treeCenter;
  const width=height*christmasTree.width/christmasTree.height;
  const top=y-height;
  ctx.save();
  ctx.fillStyle="#4d769141";
  ctx.beginPath();ctx.ellipse(x,y-7,width*.45,18,0,0,Math.PI*2);ctx.fill();

  const wave=(Math.sin(time*1.25)+1)/2;
  drawLight(ctx,x,y-10,width*.75,.26+wave*.12,"255,174,73");
  ctx.translate(x,y);
  ctx.rotate(Math.sin(time*1.1)*.008);
  ctx.drawImage(christmasTree,-width/2,-height,width,height);
  ctx.globalCompositeOperation="screen";
  const colors=["255,175,61","255,90,105","103,190,255","255,217,132"];
  for(const [index,[u,v]] of lights.entries()){
    const pulse=.32+.68*(.5+.5*Math.sin(time*2.4-v*14+index*.41))**2;
    const lx=(u-.5)*width,ly=(v-1)*height;
    drawLight(ctx,lx,ly,9+pulse*5,pulse,colors[index%colors.length]);
    ctx.fillStyle="rgba(255,249,220,"+(.28+pulse*.60)+")";
    ctx.beginPath();ctx.arc(lx,ly,1.05+pulse*1.33,0,Math.PI*2);ctx.fill();
  }

  const starY=top+height*.076-y;
  const star=.72+.28*Math.sin(time*2.1)**2;
  drawLight(ctx,0,starY,39+13*star,star,"255,177,56");
  drawLight(ctx,0,starY,16+7*star,star,"255,239,166");
  sparkle(ctx,0,starY,14+star*11,star*.95);
  for(let i=0;i<24;i++){
    const phase=(time*.44+i*.381)%1;
    const glow=Math.sin(phase*Math.PI)**3;
    const sy=-height*(.12+(i%12)*.066)-phase*19;
    const branchWidth=width*(.10+.45*(1+sy/height));
    const sx=Math.cos(i*2.4+phase*.7)*(branchWidth+9);
    if(glow>.08) sparkle(ctx,sx,sy,2+glow*(3+i%4),glow*.9);
  }
  ctx.restore();
}

function sparkle(ctx,x,y,radius,opacity) {
  ctx.fillStyle="rgba(255,235,165,"+opacity+")";
  ctx.beginPath();
  ctx.moveTo(x,y-radius);
  ctx.quadraticCurveTo(x+radius*.10,y-radius*.13,x+radius*.69,y);
  ctx.quadraticCurveTo(x+radius*.11,y+radius*.13,x,y+radius);
  ctx.quadraticCurveTo(x-radius*.11,y+radius*.13,x-radius*.69,y);
  ctx.quadraticCurveTo(x-radius*.10,y-radius*.13,x,y-radius);
  ctx.fill();
}

function drawLight(ctx,x,y,radius,pulse,color) {
  const glow=ctx.createRadialGradient(x,y,0,x,y,radius);
  glow.addColorStop(0,"rgba(255,249,209,"+pulse*.87+")");
  glow.addColorStop(.28,"rgba("+color+","+pulse*.55+")");
  glow.addColorStop(1,"rgba("+color+",0)");
  ctx.fillStyle=glow;
  ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
}

function drawVisitor(ctx,{hero,stance,x,y,size}) {
  ctx.fillStyle="rgba(46,84,130,"+(0.30-Math.min(.14,stance.lift)) +")";
  ctx.beginPath();ctx.ellipse(x,y-3,size*(.26-stance.lift*.3),size*.037,0,0,Math.PI*2);ctx.fill();
  drawRig(ctx,hero.image,x,y,size,stance);
}

const orbitRadii={x:337,y:115};
const orbitArc=[0];
for(let i=1;i<=192;i++){
  const before=(i-1)*Math.PI/96, after=i*Math.PI/96;
  orbitArc.push(orbitArc[i-1]+Math.hypot(
    orbitRadii.x*(Math.cos(after)-Math.cos(before)),
    orbitRadii.y*(Math.sin(after)-Math.sin(before))
  ));
}

function orbitAngle(progress) {
  const position=((progress%1+1)%1)*orbitArc.at(-1);
  let left=0,right=orbitArc.length-1;
  while(right-left>1){
    const middle=(left+right)>>1;
    if(orbitArc[middle]>position) right=middle;
    else left=middle;
  }
  const fraction=(position-orbitArc[left])/(orbitArc[right]-orbitArc[left]);
  return (left+fraction)*Math.PI/96;
}

function orbitPoseTime(id,time) {
  const character=characters[id];
  const local=time%7.6;
  if(local<5.15){
    const walking=local/5.15;
    if(id==="maiden"){
      const step=walking<.5 ? walking*3.50 : 4.9+(walking-.5)*4.4;
      return step;
    }
    return walking*character.walk;
  }
  const rest=(local-5.15)/2.45;
  if(id==="maiden") return 1.75+rest*3.15;
  return Math.min(character.duration-.0001,character.walk+rest*(character.duration-character.walk));
}

function lanePosition(index,count,hero,size,travel) {
  const rows=count<=4 ? [430] : count<=12 ? [288,500] : count<=18 ? [269,375,500] : [250,332,414,500];
  const row=index%rows.length;
  const laneCount=Math.ceil((count-row)/rows.length);
  const laneIndex=Math.floor(index/rows.length);
  const slot=828/laneCount;
  const width=size*Math.min(1.04,hero.image.width/hero.image.height);
  const range=Math.max(0,Math.min(218,slot/2-width*.61-10));
  return {x:66+(laneIndex+.5)*slot+travel*range,y:rows[row]};
}

const townSizes=[0,289,266,240,215,193,178,166,155,145,135,127,119,111,105,99,94,89,85,82,79,77,75,73,71];
const treeSizes=[0,265,242,221,203,187,171,156,143,132,121,110,101,96,92,88,85,82,79,76,74,72,70,68,66];
let crowdSize=0, previousFrame=0;
function frame(milliseconds) {
  const time=milliseconds/1000;
  const activeTime=motionPreference.matches ? 0 : time;
  if(participant){
    previewCtx.clearRect(0,0,300,250);
    if(scan) drawRig(previewCtx,scan.image,150,220,171,choreography(selector.value,activeTime,0).stance);
    requestAnimationFrame(frame);
    return;
  }
  const background=backdrops[activeBackground];
  const aroundTree=activeBackground==="tree" && Boolean(christmasTree);
  cover(stageCtx,background ? background.image || background.fallback : customBackground);
  const count=heroes.length;
  const targetSize=(aroundTree?treeSizes:townSizes)[count];
  const delta=Math.min(70,milliseconds-previousFrame);
  previousFrame=milliseconds;
  if(!count || !crowdSize || motionPreference.matches) crowdSize=targetSize;
  else crowdSize+=(targetSize-crowdSize)*(1-Math.exp(-delta/165));
  const visits=heroes.map((hero,i)=>{
    const character=characters[hero.record.character];
    let size=crowdSize*character.stageScale;
    const poseTime=aroundTree ? orbitPoseTime(hero.record.character,activeTime) : activeTime+i*.81;
    const action=choreography(hero.record.character,poseTime,Math.max(0,hero.danceUntil-time));
    let {x,y}=lanePosition(i,count,hero,size,action.travel);
    const stance=action.stance;
    let direction=action.direction;
    let profile=1;
    if(aroundTree){
      const orbitProgress=(Math.floor(activeTime/7.6)+smoothStep((activeTime%7.6)/5.15))*.155;
      const inner=count>12 && i%2===1;
      const ringCount=count>12 ? Math.ceil((count-Number(inner))/2) : count;
      const slot=count>12 ? Math.floor(i/2) : i;
      const angle=orbitAngle((slot+(inner?.5:0))/ringCount+orbitProgress);
      const depth=Math.sin(angle);
      x=treeCenter.x+Math.cos(angle)*(inner?243:orbitRadii.x);
      y=treeCenter.y+24+depth*(inner?72:orbitRadii.y);
      size*=(.93+depth*.07)*(inner?.89:1);
      // The x component of the oval's tangent is -sin(angle).
      direction=depth>0 ? -1 : 1;
      profile=.78+.22*smoothStep(Math.abs(depth)*4);
    }
    if(direction!==action.direction && ["bunny","fox","wolf"].includes(hero.record.character)) stance.lean*=-1;
    faceTravel(character,stance,direction,profile);
    Object.assign(hero,{x,y,size,top:y-(1+stance.lift)*size});
    return {hero,stance,x,y,size};
  });
  visits.sort((a,b)=>a.y-b.y);
  if(aroundTree){
    for(const visit of visits) if(visit.y<treeCenter.y) drawVisitor(stageCtx,visit);
    drawChristmasTree(stageCtx,activeTime);
    for(const visit of visits) if(visit.y>=treeCenter.y) drawVisitor(stageCtx,visit);
  } else {
    for(const visit of visits) drawVisitor(stageCtx,visit);
  }
  stageCtx.save();
  stageCtx.strokeStyle="#fff";
  stageCtx.lineCap="round";
  stageCtx.shadowColor="#436d9470";
  stageCtx.shadowBlur=3;
  for(let i=0;i<37;i++){
    const angle=activeTime*(i%2 ? .23 : -.31)+i*.72;
    const x=((i*103+activeTime*(8+i%8)+Math.sin(activeTime*.67+i)*17)%984+984)%984-12;
    const y=(i*37+activeTime*(14+i%12))%564-12;
    const radius=2.5+(i%5)*1.12;
    stageCtx.save();
    stageCtx.translate(x,y);
    stageCtx.rotate(angle);
    stageCtx.globalAlpha=.65+(i%3)*.145;
    stageCtx.lineWidth=radius>5 ? 1.08 : .78;
    stageCtx.beginPath();
    for(let arm=0;arm<6;arm++){
      const theta=arm*Math.PI/3;
      const ux=Math.cos(theta),uy=Math.sin(theta);
      const fork=radius*.64, tip=radius*.94, width=radius*.24;
      stageCtx.moveTo(0,0);
      stageCtx.lineTo(ux*radius,uy*radius);
      stageCtx.moveTo(ux*tip-uy*width,uy*tip+ux*width);
      stageCtx.lineTo(ux*fork,uy*fork);
      stageCtx.lineTo(ux*tip+uy*width,uy*tip-ux*width);
    }
    stageCtx.stroke();
    stageCtx.restore();
  }
  stageCtx.restore();
  if(scan){
    const character=characters[selector.value];
    previewCtx.clearRect(0,0,300,250);
    drawRig(previewCtx,scan.image,150,220,171,choreography(selector.value,activeTime,0).stance);
  }
  requestAnimationFrame(frame);
}
function dance(event) {
  const bounds=stage.getBoundingClientRect();
  const x=(event.clientX-bounds.left)*960/bounds.width,y=(event.clientY-bounds.top)*540/bounds.height;
  for(const hero of [...heroes].reverse()){
    if(Math.abs(x-hero.x)<hero.size*.46 && y<hero.y && y>hero.top){
      hero.danceUntil=performance.now()/1000+2;
      return;
    }
  }
}
stage.addEventListener("click",dance);
requestAnimationFrame(frame);

const artworkControls=[el("print"),el("demo"),el("take-photo"),photoInput,camera];
function toggleArtworkControls(disabled) {
  for(const control of artworkControls) control.disabled=disabled;
}
async function loadPhoneArtwork(){
  const id=selector.value, version=photoVersion;
  toggleArtworkControls(true);
  status.textContent="Загружаю раскраску…";
  try {
    await prepareArtwork(id);
    if(version!==photoVersion) return;
    toggleArtworkControls(false);
    if(status.textContent==="Загружаю раскраску…") status.textContent="";
  } catch {
    if(version===photoVersion) status.textContent="Раскраска не загрузилась. Проверьте Wi-Fi и обновите страницу.";
  }
}
if(participant) {
  el("room-note").hidden=false;
  el("add").textContent="Отправить на сцену";
  loadPhoneArtwork();
  refreshScene();
}
else {
  selector.disabled=true;
  toggleArtworkControls(true);
  prepareArtwork().then(()=>{
    preparePrint();
    selector.disabled=false;
    toggleArtworkControls(false);
    restoreScene(roomTransport.load());
    roomTransport.subscribe(restoreScene);
  }).catch(()=>{
    status.textContent="Шаблоны не загрузились. Проверьте комплект игры.";
  });
}
