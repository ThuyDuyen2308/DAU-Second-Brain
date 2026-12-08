// web/app/api/admin/users/[id]/route.ts
import { executeDeleteUser } from "../route";

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const resolvedParams = await params;
  return executeDeleteUser(req, resolvedParams.id);
}
