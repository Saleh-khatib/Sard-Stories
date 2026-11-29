// One-off: new Settings version whose edit and judge prompts make a new head or person fit the scene's light, skin and pose.
import "dotenv/config";
import { getDb } from "../src/db/client";
import { loadSettings, saveSettings } from "../src/settings/load";
const db = await getDb();
const s = await loadSettings(db);
const fit = " Fit the new head into the painting, do not paste it on. {skin_tone} is the child's natural complexion in daylight: render it under THIS scene's light, matching the colour, warmth, brightness and shading of the same character's visible skin in image 1 (neck, arms, hands), so the face and the body read as one person and the face is never paler, cooler or flatter than the body. Use the scene's light direction, colour temperature, rim light and shadow side, and the same softness and amount of detail as the figure's distance from the viewer. Blend the hair edges into the background with no halo, glow, light outline or cut-out edge. Keep the original head's pose, tilt and gaze: if the original looks down at something, the new head looks down at it too.";
const addFit = " {name}'s skin must take the scene's light and warmth like the skin of the people beside, never the flat light of image 3. No halo, glow, light outline or cut-out edge around {name}.";
const judgeFit = " Fitting the scene: if the new face's skin colour, brightness or warmth differs from the same character's visible neck, arms or hands or from the scene's light, if there is a halo, glow or light outline around the head, or if the head's pose or gaze direction differs from image 2, styleMatch is 4 or less and pass is false.";
const p = s.prompts;
const add = (t: string, x: string) => (t.includes(x.trim().slice(0, 40)) ? t : t + x);
const next = {
  ...s,
  prompts: {
    ...p,
    sceneEditFront: add(p.sceneEditFront, fit),
    sceneEditSide: add(p.sceneEditSide, fit),
    sceneEditBack: add(p.sceneEditBack, fit.replace("so the face and the body read as one person and the face is never paler, cooler or flatter than the body", "so the neck and the body read as one person")),
    addPerson: add(p.addPerson, addFit),
    judge: add(p.judge, judgeFit),
    judgeAddedPerson: add(p.judgeAddedPerson, " A person whose skin is paler, cooler or flatter than the scene's light, or who has a halo or glow around them, scores 4 or less."),
  },
};
const saved = await saveSettings(next, db, "Scene fit: skin under the scene's light, pose and gaze kept, no halo; judge checks the same");
console.log("saved settings version", saved.version);
process.exit(0);
