<template>
  <div class="min-h-screen bg-zinc-50 text-zinc-900">
    <main class="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-4 py-12 text-center sm:px-6">
      <div class="mb-6 flex size-12 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-sm">
        <UIcon name="i-lucide-orbit" class="size-6" />
      </div>

      <h1 class="text-3xl font-medium text-zinc-900 sm:text-4xl">
        Get a stadium crowd home safely
      </h1>
      <p class="mt-3 text-base leading-relaxed text-zinc-600">
        Plan safe post-event crowd dispersal across Kuala Lumpur’s rail and shuttle network with live transit discovery, crowd simulation, and commuter voucher rewards.
      </p>

      <div class="mt-6">
        <UButton
          to="/get-started"
          size="xl"
          color="primary"
          trailing-icon="i-lucide-arrow-right"
          label="Get started"
        />
        <UButton
          to="/sample-demo"
          size="lg"
          color="neutral"
          variant="link"
          label="Open a sample event"
          trailing-icon="i-lucide-arrow-right"
        />
      </div>
    </main>
  </div>
</template>
