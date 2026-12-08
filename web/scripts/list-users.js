const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env.local") });
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    select: { id: true, name: true, email: true, role: true, isActive: true },
  });
  console.log("DANH SÁCH USER HIỆN CÓ:");
  console.table(users);
}

main().catch(console.error).finally(() => prisma.$disconnect());
