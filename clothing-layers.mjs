// Layers 0 and 1 are the studio and body-study views.
export const footwearLayer=2;
export const trousersLayer=3;

export function markFootwear(mesh){
  mesh.layers.set(footwearLayer);
  mesh.renderOrder=1;
  // A few depth-buffer units resolve ties at the cuff. A nearer toe still wins.
  mesh.material.polygonOffset=true;
  mesh.material.polygonOffsetFactor=0;
  mesh.material.polygonOffsetUnits=4;
}

export function markTrousers(mesh){
  if(!mesh.isMesh)return;
  mesh.layers.set(trousersLayer);
  mesh.renderOrder=2;
}

export function setFittingLayers(camera,bodyOnly){
  camera.layers.set(bodyOnly?1:0);
  if(!bodyOnly){
    camera.layers.enable(footwearLayer);
    camera.layers.enable(trousersLayer);
  }
}
