"use client";

import { useMemo } from "react";
import PeopleTop from "@/components/people/PeopleTop";
import type { PersonLite } from "@/lib/people";
import { expandPeople, type CompactPeople } from "@/lib/people-compact";

// 人材トップに、ちぢめた形（lib/people-compact.ts）で受け取った人を、元の形にもどして渡す。
// 画面に送るデータを小さくするため（540人で約210KB → 項目名と店名を1回だけにする）。見られる人・項目は同じ。
type Props = Omit<React.ComponentProps<typeof PeopleTop>, "people" | "resigned"> & { people: CompactPeople; resigned: CompactPeople };

export default function PeopleTopCompact({ people, resigned, ...rest }: Props) {
  const p: PersonLite[] = useMemo(() => expandPeople(people), [people]);
  const r: PersonLite[] = useMemo(() => expandPeople(resigned), [resigned]);
  return <PeopleTop people={p} resigned={r} {...rest} />;
}
