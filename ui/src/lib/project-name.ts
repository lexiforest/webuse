export function projectNameError(name: string): string | undefined {
  if (!name || name.length > 120) return "Use a project name between 1 and 120 characters.";
  if (name !== name.trim() || /[\u0000-\u001f\u007f]/.test(name)) return "Project names cannot contain control characters or surrounding whitespace.";
}

export function workspaceNameError(name: string): string | undefined {
  if (!name || name.length > 240) return "Use a workspace folder name between 1 and 240 characters.";
  if (name !== name.trim() || name === "." || name === ".." || /[/\\<>:"|?*\u0000-\u001f\u007f]/.test(name) || name.endsWith(".")) return "Use a folder name, without paths or special characters.";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return "This folder name is reserved. Choose another project name.";
}

export function projectFolderName(name: string): string {
  const error = projectNameError(name);
  if (error) throw new Error(error);
  const folder = name.normalize("NFKC")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1_$2")
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1_$2")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");
  if (!folder) throw new Error("Use a project name containing at least one letter or number.");
  const folderError = workspaceNameError(folder);
  if (folderError) throw new Error(folderError);
  return folder;
}
