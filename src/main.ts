import { Device } from './device/device';
import { createPetScreen } from './pet/index';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const device = new Device(canvas);

const modelUrl = new URL('assets/pocketling.glb', document.baseURI).href;
await device.load(modelUrl);
device.setPet(createPetScreen(device.renderer));
device.start();
