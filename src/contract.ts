import type { Texture, WebGLRenderer } from 'three';

export type ButtonId = 'a' | 'b' | 'c';

export type TouchPhase = 'down' | 'move' | 'up' | 'cancel';

export interface PetScreen {
  readonly texture: Texture;

  readonly cells: number;

  readonly backlight: number;

  update(dt: number): boolean;

  button(id: ButtonId, down: boolean): void;

  touch(phase: TouchPhase, u: number, v: number): void;

  motion(roll: number, pitch: number, spin: number): void;

  attachAudio(ctx: AudioContext, out: AudioNode): void;

  dispose(): void;
}

export type CreatePetScreen = (renderer: WebGLRenderer) => PetScreen;
