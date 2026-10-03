import ExperienceLoader from "@/components/ExperienceLoader";
import Directory from "@/components/ui/Directory";

export default function Home() {
  return (
    <main>
      {/* the console: globe (left screen) + info panel (right screen, explore only) */}
      <section id="world" className="relative w-full overflow-hidden md:h-dvh">
        <ExperienceLoader />
      </section>

      {/* the directory: every project, sortable */}
      <Directory />
    </main>
  );
}
