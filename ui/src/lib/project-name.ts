export function projectNameError(name: string): string | undefined {
  if (!name || name.length > 120) return "Use a project name between 1 and 120 characters.";
  if (name !== name.trim() || name === "." || name === ".." || /[/\\<>:"|?*\u0000-\u001f\u007f]/.test(name) || name.endsWith(".")) return "Use a folder name, without paths or special characters.";
  if (/^(skills|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return "This folder name is reserved. Choose another project name.";
}
