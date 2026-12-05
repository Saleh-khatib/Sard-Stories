import { constants } from "node:fs";
import { copyFile } from "node:fs/promises";

/**
 * Copy a file as a copy-on-write clone where the disk supports it (APFS on a Mac, btrfs or XFS on Linux): the copy takes
 * no extra space until one side is changed, and changing one side never changes the other. On a disk without clones it
 * falls back to an ordinary byte copy, so the result is always an independent file with identical bytes.
 */
export function cloneFile(src: string, dst: string): Promise<void> {
  return copyFile(src, dst, constants.COPYFILE_FICLONE);
}
