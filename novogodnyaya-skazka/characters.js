"use strict";
const sheet = {width:840,height:1000,marks:[[64,64],[776,64],[776,936],[64,936]],size:52};
const characters = {
  snowman:{name:"Снеговик",stageScale:1.03,facing:1,duration:7.2,walk:4.8,rate:3.1},
  bunny:{name:"Зайчик",stageScale:.66,facing:1,duration:5.4,walk:5.4,rate:1},
  bear:{name:"Медведь",stageScale:1.06,facing:1,duration:8.4,walk:5.7,rate:2},
  fox:{name:"Лиса",stageScale:.86,facing:-1,duration:6.3,walk:4.6,rate:4.3},
  wolf:{name:"Волк",stageScale:.82,facing:1,duration:7.6,walk:4.8,rate:2.7},
  frost:{name:"Дед Мороз",unique:true,template:"felt-boots-biped",stageScale:1.17,facing:1,duration:8.8,walk:5.3,rate:2.25},
  maiden:{name:"Снегурочка",unique:true,stageScale:1.10,facing:1,duration:8.2,walk:7.1,rate:2.4}
};
let artworkScript;
function loadLocalScript(src) {
  return new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src=src;
    script.onload=resolve;
    script.onerror=reject;
    document.head.append(script);
  });
}

async function prepareArtwork(id) {
  if(!participant || id===undefined){
    artworkScript ||= loadLocalScript("artwork.js").catch(error=>{artworkScript=null;throw error;});
    await artworkScript;
  }
  const entries=id ? [[id,characters[id]]] : Object.entries(characters);
  await Promise.all(entries.map(async ([key,character])=>{
    if(character.bounds) return;
    let entry;
    if(participant){
      const response=await fetch("/api/artwork?hero="+encodeURIComponent(key),{signal:AbortSignal.timeout(8500)});
      if(response.ok) entry=await response.json();
      else {
        artworkScript ||= loadLocalScript("artwork.js").catch(error=>{artworkScript=null;throw error;});
        await artworkScript;
        entry=artwork[key];
      }
    } else entry=artwork[key];
    const {line,demo,...bounds}=entry;
    const images=await Promise.all([loadImage(line),loadImage(demo)]);
    Object.assign(character,{id:key,bounds,line:images[0],demo:images[1]});
  }));
}

function drawSheet(ctx,character,colored=false) {
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle="#111";
  for(const [x,y] of sheet.marks) {
    ctx.fillRect(x-sheet.size/2,y-sheet.size/2,sheet.size,sheet.size);
  }
  ctx.drawImage(colored?character.demo:character.line,character.bounds.x,character.bounds.y);
}

function maskDrawing(texture,character,cutout=false) {
  const {x,y,width,height}=character.bounds;
  const canvas=makeCanvas(width,height);
  const ctx=canvas.getContext("2d");
  ctx.drawImage(texture,cutout?0:-x,cutout?0:-y);
  ctx.globalCompositeOperation="destination-in";
  ctx.drawImage(character.line,0,0);
  ctx.globalCompositeOperation="source-over";
  // Keep the sampling gutter around the silhouette fully transparent.
  ctx.clearRect(0,0,width,3);
  ctx.clearRect(0,height-3,width,3);
  ctx.clearRect(0,0,3,height);
  ctx.clearRect(width-3,0,3,height);
  return canvas;
}

function smoothStep(t) {
  const value=Math.max(0,Math.min(1,t));
  return value*value*(3-2*value);
}

function choreography(id,time,dance) {
  const {duration,walk,rate}=characters[id];
  const leg=Math.floor(time/duration);
  const local=time-leg*duration;
  const direction=leg%2 ? -1 : 1;
  const moving=Math.sin(Math.PI*smoothStep(local/walk))**.33;
  const pose={id,time,turn:1,stretch:1,lean:0,lift:0,stride:0,gesture:0};
  let progress=smoothStep(local/walk);
  const beat=Math.sin(local*rate*Math.PI);
  const gesture=Math.sin(Math.PI*smoothStep((local-walk)/(duration-walk || 1)));
  pose.gesture=gesture;
  pose.stride=moving*beat;

  switch(id){
    case "bunny":
      pose.stride=Math.sin(local*5.2*Math.PI)*moving;
      pose.lift=Math.abs(pose.stride)*.047;
      pose.lean=direction*moving*.072;
      pose.gesture=Math.sin(local*4.9)*.48;
      break;
    case "bear":
      pose.lean=pose.stride*.10;
      pose.stretch=1+gesture*.14;
      pose.lift=Math.abs(pose.stride)*.032;
      break;
    case "fox":
      pose.lean=direction*(moving*.09-gesture*.06);
      pose.lift=Math.abs(pose.stride)*.075;
      pose.stretch=1-.055*Math.abs(pose.stride);
      pose.gesture=Math.sin(local*9)*(.27+.56*gesture);
      break;
    case "wolf":
      pose.lean=direction*(moving*.045-gesture*.12);
      pose.lift=Math.abs(pose.stride)*.038;
      pose.stretch=1+gesture*.12;
      break;
    case "frost":
      pose.lean=pose.stride*.046;
      pose.lift=Math.abs(pose.stride)*.018;
      pose.gesture=gesture*(.82+.18*Math.sin(local*10));
      break;
    case "maiden": {
      const twirl=smoothStep((local-1.75)/3.15);
      const profile=Math.cos(twirl*2*Math.PI);
      pose.turn=Math.sign(profile || 1)*Math.max(.72,Math.abs(profile));
      // A twirl takes place in one spot before walking resumes.
      progress=.38*smoothStep(local/1.75)+.62*smoothStep((local-4.9)/(walk-4.9));
      if(local>=1.75 && local<=4.9) pose.stride=0;
      pose.gesture=Math.sin(twirl*2*Math.PI);
      pose.lean=Math.sin(local*2.3)*.052*(.3+.7*moving);
      pose.lift=Math.sin(twirl*Math.PI)*.09;
      break;
    }
    default:
      pose.lean=pose.stride*.055;
      pose.lift=Math.abs(pose.stride)*.025;
      pose.gesture=gesture*(.70+.30*Math.sin(local*11));
  }
  if(dance){
    pose.lift+=Math.abs(Math.sin(time*10))*.10;
    pose.lean+=Math.sin(time*12)*.15;
    pose.gesture+=Math.sin(time*11)*.6;
  }
  return {direction,travel:direction*(progress*2-1),distance:(leg+progress)*duration,stance:pose};
}


function faceTravel(character,stance,direction,profile=1) {
  stance.turn*=character.facing*direction*profile;
}

// Every frame deforms the same continuous image. Grid vertices are shared by neighboring triangles.
function jointPoint(u,v,pose,width,height) {
  const {id,time,stride,gesture}=pose;
  const lower=smoothStep((v-.70)/.30);
  const upper=1-smoothStep(v/.60);
  const side=(u-.5)*2;
  // Two alternating steps, with the body and coat moving much less than the feet.
  const bootSide=Math.max(-1,Math.min(1,side*2.5));
  const step=stride*bootSide;
  const armEdge=smoothStep((Math.abs(side)-.34)/.58);
  const armHeight=(1-smoothStep(Math.abs(v-.60)/.28))*armEdge;
  let dx=step*lower*.105-stride*bootSide*armHeight*.036;
  let dy=-Math.max(0,step)*lower*.096+stride*bootSide*armHeight*.032;
  switch(id){
    case "snowman": {
      const hand=smoothStep((u-.62)/.38)*(1-smoothStep((v-.41)/.43));
      dx+=gesture*hand*.08;
      dy-=gesture*hand*.13;
      break;
    }
    case "bunny":
      dx+=upper**2*(.12*gesture+.027*Math.sin(time*3));
      dy+=gesture*upper**2*.035;

      break;
    case "bear": {
      const shoulder=smoothStep((u-.20)/.60)*Math.sin(Math.PI*v)**2;
      dx+=gesture*shoulder*.036;
      dy-=stride*shoulder*.055+gesture*smoothStep((u-.38)/.46)*.09;
      break;
    }
    case "fox": {
      const tail=smoothStep((u-.49)/.46)*(1-smoothStep((v-.28)/.49));
      dx+=tail*gesture*.11;
      dy-=tail*gesture*.14;
      break;
    }
    case "wolf": {
      const muzzle=smoothStep((u-.34)/.66)*(1-smoothStep((v-.26)/.27));
      dx+=gesture*muzzle*.055;
      dy-=gesture*muzzle*.14;
      dy-=gesture*smoothStep((u-.64)/.36)*Math.sin(Math.PI*v)**2*.05;
      break;
    }
    case "frost": {
      const staff=smoothStep((u-.71)/.25);
      const palm=smoothStep((.37-u)/.37)*Math.sin(Math.PI*v)**2;
      dx+=staff*gesture*(.56-v)*.15-palm*gesture*.055;
      dy-=palm*gesture*.06;
      break;
    }
    case "maiden": {
      const braid=smoothStep((u-.50)/.5)*Math.sin(Math.PI*v)**2;
      dx+=side*lower*gesture*.12;
      dy-=braid*(Math.sin(time*4-v*5)*.063+gesture*.035);
      break;
    }
  }
  return {x:(u+dx)*width,y:(v+dy)*height};
}

function paintTriangle(ctx,image,one,two,three,sx,sy,w,h,upper) {
  const centerX=(one.x+two.x+three.x)/3, centerY=(one.y+two.y+three.y)/3;
  const [a,b,c]=[one,two,three].map(point=>{
    const dx=point.x-centerX,dy=point.y-centerY,scale=5.1/Math.hypot(dx,dy);
    return [point.x+dx*scale,point.y+dy*scale];
  });
  ctx.save();
  ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.lineTo(...c);ctx.closePath();
  ctx.clip();
  if(upper) {
    ctx.transform((two.x-one.x)/w,(two.y-one.y)/w,(three.x-one.x)/h,(three.y-one.y)/h,one.x,one.y);
  } else {
    ctx.transform((one.x-two.x)/w,(one.y-two.y)/w,(one.x-three.x)/h,(one.y-three.y)/h,
      two.x+three.x-one.x,two.y+three.y-one.y);
  }
  const left=Math.max(0,sx-7),top=Math.max(0,sy-7);
  const right=Math.min(image.width,sx+w+7),bottom=Math.min(image.height,sy+h+7);
  ctx.drawImage(image,left,top,right-left,bottom-top,left-sx,top-sy,right-left,bottom-top);
  ctx.restore();
}

let rigBuffer;

function drawRig(ctx,image,x,y,size,pose) {
  const {width,height}=image;
  const padding=120;
  const quality=size<100 ? .60 : 1;
  const bufferWidth=Math.ceil((width+padding*2)*quality);
  const bufferHeight=Math.ceil((height+padding*2)*quality);
  if(!rigBuffer) rigBuffer=makeCanvas(864,1000);
  const work=rigBuffer.getContext("2d");
  work.setTransform(1,0,0,1,0,0);
  // Clear the entire reused canvas. At fractional scales the resampler
  // can sample beyond the visible source rectangle.
  work.clearRect(0,0,rigBuffer.width,rigBuffer.height);
  work.setTransform(quality,0,0,quality,padding*quality,padding*quality);
  const columns=quality<1 ? 4 : 6, rows=quality<1 ? 6 : 8;
  const xs=Array.from({length:columns+1},(_,i)=>Math.round(i*width/columns));
  const ys=Array.from({length:rows+1},(_,i)=>Math.round(i*height/rows));
  let above=xs.map(x=>jointPoint(x/width,0,pose,width,height));
  for(let row=0;row<rows;row++){
    const top=ys[row],h=ys[row+1]-top;
    const below=xs.map(x=>jointPoint(x/width,ys[row+1]/height,pose,width,height));
    for(let col=0;col<columns;col++){
      const left=xs[col],w=xs[col+1]-left;
      paintTriangle(work,image,above[col],above[col+1],below[col],left,top,w,h,true);
      paintTriangle(work,image,below[col+1],below[col],above[col+1],left,top,w,h,false);
    }
    above=below;
  }
  const scale=size/Math.max(height,width*.95);
  ctx.save();
  ctx.translate(x,y-pose.lift*size);
  ctx.rotate(pose.lean);
  ctx.scale(scale*pose.turn/Math.sqrt(pose.stretch),scale*pose.stretch);
  ctx.drawImage(rigBuffer,0,0,bufferWidth,bufferHeight,-width/2-padding,-height-padding,bufferWidth/quality,bufferHeight/quality);
  ctx.restore();
}



