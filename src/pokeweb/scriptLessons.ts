import { lessonCopy } from "./academyLessonCopy";
/** Each exercise has a playable example, a small change, and a transfer task. */
export const units = [
  "Scripting fundamentals",
  "Your first NPC",
  "Items and rewards",
  "Decisions and progression",
  "Warps and triggers",
  "Gifts and services",
  "Trainers and encounters",
  "Movement and cutscenes",
  "Secret expedition",
  "Troubleshooting scripts", "Flags and progression", "Advanced trainer battles", "Rewards and encounters", "Dynamic dialogue", "Editing story events", "Level scripts", "Custom gifts", "Partner events", "Party services and events", "Quests and trades", "Advanced projects",
];
const unitEnds = [6, 13, 21, 28, 35, 42, 48, 50, 58, 66, 76, 85, 93, 102, 103, 104, 108, 113, 116];
export type ScriptLesson = { id: number; unit: number; title: string; concept: string; setup: string; task: string; challenge: string; prerequisites: readonly number[] };
// Direct review links keyed by stable lesson IDs. These are recommendations.
const prerequisitesByLesson: Partial<Record<number, readonly number[]>> = {
  2: [1, 51, 53], 3: [1, 2], 4: [2], 5: [1, 3], 6: [2, 3],
  7: [3], 8: [2], 9: [8], 10: [3, 7], 11: [10], 12: [11], 13: [11, 12],
  14: [3, 12], 15: [12, 14], 16: [14], 17: [7, 11], 18: [2, 15],
  19: [16, 18], 20: [15], 21: [11, 17, 20],
  23: [22], 24: [3, 20], 25: [20, 24], 26: [25], 27: [14, 22],
  28: [16, 23, 27],
  29: [3], 30: [11, 29], 31: [30], 32: [14, 30], 33: [3], 34: [16, 33],
  35: [14, 33],
  36: [2], 37: [29], 38: [14, 36], 39: [11, 38], 40: [37], 41: [39, 40],
  134: [26, 94], 135: [134], 136: [18, 134], 137: [135, 136],
  133: [2, 3, 18, 40, 41], 42: [16, 38, 39],
  43: [2, 3], 44: [1, 2], 45: [43], 46: [27, 40], 47: [43, 46],
  48: [25, 43, 44],
  49: [3, 14], 50: [27, 41, 42],
  51: [1], 52: [1, 51], 53: [51, 52], 54: [10, 53], 55: [10, 54],
  56: [54, 55], 57: [14, 29, 52], 58: [3, 51, 52],
  59: [14, 20], 60: [11, 18], 61: [18, 60], 62: [36, 39], 63: [15, 60],
  64: [19, 20], 65: [8, 60], 66: [18, 51],
  67: [36], 68: [38], 69: [67, 68], 70: [68], 71: [30, 68],
  72: [38, 52], 73: [11, 39, 55], 74: [39, 62], 75: [68, 71, 73],
  76: [52, 72],
  77: [8], 78: [9], 79: [11, 17], 80: [73, 79], 81: [29, 30, 59],
  82: [30, 81], 83: [40], 84: [18, 41, 83], 85: [41, 84],
  86: [1, 52], 87: [86], 88: [87], 89: [87], 90: [1, 52], 91: [14, 32],
  92: [86, 88], 93: [3],
  94: [26, 53], 95: [43, 94], 96: [3, 94], 97: [33, 94], 98: [23, 94],
  99: [27, 64], 100: [11, 96, 97], 101: [94], 102: [95],
  103: [30, 82], 104: [57, 70, 94],
  105: [14, 17, 103], 106: [24, 43, 45], 107: [34, 73, 74],
  108: [31, 49], 109: [17, 89, 91], 110: [29, 71, 88],
  111: [14, 20, 60], 112: [17, 30, 105], 113: [82, 105, 110],
  118:[117], 119:[117], 120:[119], 121:[118,120], 122:[121], 123:[118], 124:[123],
  125:[3,6,51], 126:[60,61,63,65], 127:[39,62,67,72], 128:[14,91,93],
  129:[54,55,56], 130:[53,94,114], 131:[27,64,99], 132:[3,58],
  114: [23, 35, 55], 115: [33, 75, 91], 116: [20, 103, 108],
};

// Storage and custom copy use permanent IDs. Only the course order determines navigation and numbering.
const order = unitEnds.map((end,i)=>Array.from({length:end-(unitEnds[i-1]??0)},(_,j)=>(unitEnds[i-1]??0)+j+1));
order.unshift([117,118,119,120,121,122,123,124]);
order[9] = [57,58,132];
order[1].splice(1,0,51,52,53);
order[1].push(125);
order[2].splice(order[2].indexOf(10)+1,0,54,55,56,129);
for (const [after,id] of [[41,133],[65,126],[76,127],[93,128],[114,130],[100,131]]) {
  const unit=order.find(ids=>ids.includes(after))!;
  unit.splice(unit.indexOf(after)+1,0,id);
}
order.splice(15, 0, [134, 135, 136, 137]);
export const scriptLessons: ScriptLesson[] = order.flatMap((ids,unit)=>ids.map(id=>{
  const [title,concept,setup,task,challenge]=lessonCopy[id];
  return {id,unit,title,concept,setup,task,challenge,prerequisites:prerequisitesByLesson[id]??[]};
}));
const byId = new Map(scriptLessons.map((lesson,index)=>[lesson.id,{lesson,index}]));
export const lessonById=(id:number)=>byId.get(id)!.lesson;
export const nextLesson=(id:number):ScriptLesson|undefined=>scriptLessons[byId.get(id)!.index+1];
export function lessonNumber(id:number) {
  const {index,lesson}=byId.get(id)!;
  return lesson.unit===0 ? "0."+(index+1) : String(index+1-order[0].length);
}
