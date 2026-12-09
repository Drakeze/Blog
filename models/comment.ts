export interface Comment {
  _id?: string;
  postId: string; // post slug
  userId: string;
  userDisplayName: string;
  userImageUrl?: string;
  content: string;
  parentId?: string; // ObjectId string of parent comment; absent = top-level
  createdAt: Date;
  updatedAt: Date;
}
