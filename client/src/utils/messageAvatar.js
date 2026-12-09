function getId(person) {
  return String(person?.id || person?._id || '');
}

export function getMessageAvatarUser(message, relationship, currentUser, currentUserId) {
  const sender = message?.sender && typeof message.sender === 'object'
    ? message.sender
    : {};
  const senderId = getId(sender) || String(message?.sender || '');
  const relationshipParticipants = [relationship?.mentee, relationship?.mentor];
  const senderParticipant = relationshipParticipants.find((person) =>
    getId(person) === senderId);

  if (senderId && senderId === String(currentUserId || '')) {
    return {
      ...senderParticipant,
      ...currentUser,
      profilePhoto: currentUser?.profilePhoto || senderParticipant?.profilePhoto || '',
    };
  }

  return {
    ...sender,
    ...senderParticipant,
    profilePhoto: sender?.profilePhoto || senderParticipant?.profilePhoto || '',
  };
}
