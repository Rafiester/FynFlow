import { notFound } from "next/navigation";

export default async function DesignSystemPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  const { DesignSystemShowcase } = await import("./showcase");
  return <DesignSystemShowcase />;
}
