// Only the standalone visual bundle replaces the Next image runtime.
// Keep the canonical artwork, dimensions and classes.
import React from "react";
import logo from "../public/logo-klasse-ui.png?url";
export default function FixtureImage({src,alt,width,height,className}: {src:string;alt:string;width?:number;height?:number;className?:string}){
 return src==="/logo-klasse-ui.png"?<img src={logo} alt={alt} width={width} height={height} className={className}/>:null;
}
