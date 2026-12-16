/** The name to sign a message with. The sample profile's placeholder is nobody: an empty name makes letters show "[Your name]" and prompts the person to fill it in. */
export const senderName = (user: { id: string; name: string }): string => (user.id === "u-demo" && user.name === "Demo User" ? "" : user.name);
