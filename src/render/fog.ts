import { type Fog, ShaderChunk } from 'three';

/**
 * Global radial fog. Replaces three.js' depth fog with a fog based on the
 * horizontal distance to the point where the camera's view ray meets the ice
 * (= the player we follow), plus a white "wall" ringing the playable area.
 *
 * The wall radius / strength are animated during the climax. To avoid
 * per-material uniforms they are packed into the stock fog uniforms:
 *   fogNear = near + 1000 * round(wallStrength * 100)
 *   fogFar  = far  + 1000 * round(wallRadius)
 * so every built-in and custom material that uses fog picks them up.
 */
export function installRadialFog(): void {
  ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec2 vFogDelta;
  varying vec2 vFogWorld;
#endif
`;
  ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  {
    vec3 fogWorld = transpose( mat3( viewMatrix ) ) * mvPosition.xyz + cameraPosition;
    vec3 fogFwd = -vec3( viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2] );
    float fogT = -cameraPosition.y / min( fogFwd.y, -0.05 );
    vec3 fogCenter = cameraPosition + fogFwd * fogT;
    vFogDelta = fogWorld.xz - fogCenter.xz;
    vFogWorld = fogWorld.xz;
  }
#endif
`;
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec2 vFogDelta;
  varying vec2 vFogWorld;
  uniform float fogNear;
  uniform float fogFar;
  uniform float fogDensity;
  #define FOG_WALL_R floor( fogFar / 1000.0 )
  #define FOG_FAR ( fogFar - FOG_WALL_R * 1000.0 )
  #define FOG_WALL_K ( floor( fogNear / 1000.0 ) * 0.01 )
  #define FOG_NEAR ( fogNear - floor( fogNear / 1000.0 ) * 1000.0 )
  float radialFog() {
    return max(
      smoothstep( FOG_NEAR, FOG_FAR, length( vFogDelta ) ),
      FOG_WALL_K * smoothstep( FOG_WALL_R - 1.0, FOG_WALL_R + 9.0 + max( FOG_WALL_R - 66.0, 0.0 ) * 0.6, length( vFogWorld ) )
    );
  }
#endif
`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, radialFog() );
#endif
`;
}

/** Pack the radial-fog parameters into a THREE.Fog (see installRadialFog). */
export function setFogParams(fog: Fog, near: number, far: number, wallR: number, wallStrength: number): void {
  fog.near = near + 1000 * Math.round(Math.max(0, Math.min(1, wallStrength)) * 100);
  fog.far = Math.min(far, 999) + 1000 * Math.round(wallR);
}
