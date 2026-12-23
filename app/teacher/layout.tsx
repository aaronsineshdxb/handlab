import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Teacher desk | HANDLAB",
  description:
    "Host a classroom session, share a 5-character join code, monitor student progress live, and export results as CSV.",
};

export default function TeacherLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
